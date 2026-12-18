import React, { useEffect, useState } from 'react';
import { showDialog, ThemedDialogHost } from './src/components/ThemedDialog';
import { Linking, View } from 'react-native';
import { NavigationContainer, DarkTheme, DefaultTheme, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { ThemeProvider, useTheme } from './src/context/ThemeContext';
import HomeScreen from './src/screens/HomeScreen';
import DetailsScreen from './src/screens/DetailsScreen';
import PlayerScreen from './src/screens/PlayerScreen';
import CastProfileScreen from './src/screens/CastProfileScreen';
import { CatalogScreen, SectionListScreen, SearchScreen } from './src/screens/CatalogScreens';
import { SportsScreen, SportsMatchScreen } from './src/screens/SportsScreen';
import { LiveTVScreen, LivePlayerScreen } from './src/screens/LiveTvScreen';
import MusicScreen from './src/screens/MusicScreen';
import MusicPlayerScreen from './src/screens/MusicPlayerScreen';
import DramaScreen from './src/screens/DramaScreen';
import OfflineDramaScreen from './src/screens/OfflineDramaScreen';
import { NovelsScreen, NovelChaptersScreen, ReaderScreen, NewsScreen, NewsArticleScreen } from './src/screens/ReadingScreens';
import { MyListScreen, HistoryScreen, DownloadsScreen, ProfileScreen, SettingsScreen } from './src/screens/LibraryScreens';
import { updateService } from './src/api/updateService';
import * as Notifications from 'expo-notifications';
import { configureNotifications, notifyUpdateAvailable, registerPushToken, recordPushInInbox, refreshServerInbox } from './src/api/notifications';
import { ensureWelcomeNotice, maybeAddTrendingDigest } from './src/api/notificationDigest';
import NotificationCenterScreen from './src/screens/NotificationCenterScreen';
import AnimatedSplash from './src/components/AnimatedSplash';
import { authService, friendlyAuthError, syncService } from './src/backend';
import type { RootStackParamList } from './src/navigation';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator();
const navigationRef = createNavigationContainerRef<any>();
// offlineFirst: queries fail fast offline instead of pausing forever,
// so screens can show cached content + a small banner (v1.1.7).
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5 * 60 * 1000, networkMode: 'offlineFirst' } } });

function Tabs() {
  const { colors } = useTheme();
  return (
    <Tab.Navigator screenOptions={({ route }) => ({
      headerShown: false,
      tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.glassBorder, borderTopWidth: 1, height: 62, paddingTop: 6, paddingBottom: 8 },
      tabBarActiveTintColor: colors.accent, tabBarInactiveTintColor: colors.muted,
      tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
      tabBarIcon: ({ color, size, focused }) => {
        const icons: Record<string, string> = { Home: 'home', Drama: 'phone-portrait', Live: 'radio', Sports: 'football', Downloads: 'download' };
        const base = icons[route.name] ?? 'ellipse';
        return (
          <View style={{ alignItems: 'center' }}>
            <Ionicons name={(focused ? base : `${base}-outline`) as any} size={size} color={color} />
            <View style={{ width: focused ? 22 : 0, height: 3, borderRadius: 2, marginTop: 3, backgroundColor: colors.accent }} />
          </View>
        );
      },
    })}>
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Drama" component={DramaScreen} />
      <Tab.Screen name="Live" component={LiveTVScreen} options={{ title: 'Live TV' }} />
      <Tab.Screen name="Sports" component={SportsScreen} />
      <Tab.Screen name="Downloads" component={DownloadsScreen} />
    </Tab.Navigator>
  );
}

function Root() {
  const { colors, isDark } = useTheme();
  const [showSplash, setShowSplash] = useState(true);
  useEffect(() => {
    configureNotifications().then(() => registerPushToken()).catch(() => {});
    refreshServerInbox().catch(() => {}); // server messages land in inbox even if push never displayed
    // Notification Center inbox: one-time welcome notice + daily trending
    // digest (real trending data, throttled, respects category toggles).
    ensureWelcomeNotice().catch(() => {});
    maybeAddTrendingDigest().catch(() => {});
    // Server push (FCM): mirror into Notification Center inbox on arrival,
    // and route taps by deep link (title > downloads > Notification Center).
    const fgSub = Notifications.addNotificationReceivedListener((n) => {
      recordPushInInbox(n.request.content.data as any,
        n.request.content.title, n.request.content.body).catch(() => {});
    });
    const onNotificationTap = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const { data, title, body } = response.notification.request.content;
      recordPushInInbox(data as any, title, body).catch(() => {});
      const d = (data ?? {}) as Record<string, string>;
      const go = () => {
        if (!navigationRef.isReady()) return;
        const deepLink = d.deepLink || '';
        if (deepLink.startsWith('maxmovies://title/')) {
          const id = deepLink.slice('maxmovies://title/'.length).split(/[/?#]/)[0];
          if (id) { navigationRef.navigate('Details', { id }); return; }
        }
        if (deepLink.startsWith('maxmovies://drama/')) {
          const id = deepLink.slice('maxmovies://drama/'.length).split(/[/?#]/)[0];
          if (id) { navigationRef.navigate('Drama', { id: decodeURIComponent(id) }); return; }
        }
        if (d.category === 'downloads' || String(d.type || '').includes('download')) {
          navigationRef.navigate('Tabs', { screen: 'Downloads' }); return;
        }
        navigationRef.navigate('NotificationCenter');
      };
      // Cold start from a tap: navigation may not be ready yet.
      if (navigationRef.isReady()) go(); else setTimeout(go, 600);
    };
    const sub = Notifications.addNotificationResponseReceivedListener(onNotificationTap);
    Notifications.getLastNotificationResponseAsync().then(onNotificationTap).catch(() => {});
    // Google/email sign-in returns here: maxmovies://auth-callback#tokens
    const handledAuthUrls = new Set<string>();
    const onAuthUrl = (url: string | null) => {
      if (!url || !url.startsWith('maxmovies://auth-callback') || handledAuthUrls.has(url)) return;
      handledAuthUrls.add(url);
      authService.handleAuthCallback(url).then((r) => {
        if (r.data) {
          syncService.syncAll().catch(() => {}); // deduped with Profile's own sync
          registerPushToken().catch(() => {}); // claim guest token for account
          showDialog('Welcome to MaxMovies', 'You’re signed in. Your My List and watch history will sync to your account.');
          setTimeout(() => { if (navigationRef.isReady()) navigationRef.navigate('Profile'); }, 400);
        } else {
          showDialog('Sign-in didn’t finish', friendlyAuthError(r.error));
        }
      }).catch(() => showDialog('Sign-in didn’t finish', friendlyAuthError('network')));
    };
    Linking.getInitialURL().then(onAuthUrl).catch(() => {});
    const linkSub = Linking.addEventListener('url', ({ url }) => onAuthUrl(url));
    updateService.check().then((u) => {
      if (!u.available || !u.url) return;
      notifyUpdateAvailable(u.version, u.title, u.notes);
      showDialog(`MaxMovies v${u.version} available`,
        [u.title, ...(u.notes ?? []).map((n) => `• ${n}`), '', 'The update downloads inside MaxMovies, then Android asks you to tap Install. Your downloads and settings are kept.'].join('\n'),
        [...(u.mandatory ? [] : [{ text: 'Later', style: 'cancel' as const }]),
         { text: 'Update now', onPress: () => updateService.downloadAndInstall(u).catch(() => Linking.openURL(u.url)) }]);
    }).catch(() => {});
    return () => { sub.remove(); fgSub.remove(); linkSub.remove(); };
  }, []);
  const navTheme = isDark
    ? { ...DarkTheme, colors: { ...DarkTheme.colors, background: colors.bg, card: colors.surface, text: colors.text, border: colors.border, primary: colors.accent } }
    : { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.bg, card: colors.surface, text: colors.text, border: colors.border, primary: colors.accent } };
  // Deep links (share button): maxmovies://title/<id> opens Details,
  // maxmovies://drama/<id> opens the Short Drama feed on that series.
  // Drama is a stack screen over the tabs (like Music), so the feed
  // covers the tab bar without a cramped sixth tab.
  const linking: any = {
    prefixes: ['maxmovies://'],
    config: { screens: { Tabs: { screens: { Home: 'home' } }, Details: 'title/:id', Drama: 'drama/:id' } },
  };
  return (
    <>
    <NavigationContainer ref={navigationRef} theme={navTheme} linking={linking}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="Tabs" component={Tabs} />
        <Stack.Screen name="Details" component={DetailsScreen} />
        <Stack.Screen name="Player" component={PlayerScreen} />
        <Stack.Screen name="CastProfile" component={CastProfileScreen} />
        <Stack.Screen name="SectionList" component={SectionListScreen}
          options={({ route }: any) => ({ headerShown: true, title: route.params.sectionTitle })} />
        <Stack.Screen name="Catalog" component={CatalogScreen}
          options={({ route }: any) => ({ headerShown: true, title: route.params.kind === 'trending' ? 'Trending' : route.params.kind === 'series' ? 'Series' : 'Movies' })} />
        <Stack.Screen name="Search" component={SearchScreen} />
        <Stack.Screen name="LiveTV" component={LiveTVScreen} />
        <Stack.Screen name="LivePlayer" component={LivePlayerScreen} />
        <Stack.Screen name="Sports" component={SportsScreen} />
        <Stack.Screen name="SportsMatch" component={SportsMatchScreen} />
        <Stack.Screen name="Music" component={MusicScreen} />
        <Stack.Screen name="MusicPlayer" component={MusicPlayerScreen} />
        <Stack.Screen name="Drama" component={DramaScreen} />
        <Stack.Screen name="OfflineDrama" component={OfflineDramaScreen} />
        <Stack.Screen name="Novels" component={NovelsScreen} />
        <Stack.Screen name="NovelChapters" component={NovelChaptersScreen} />
        <Stack.Screen name="Reader" component={ReaderScreen} />
        <Stack.Screen name="News" component={NewsScreen} />
        <Stack.Screen name="NewsArticle" component={NewsArticleScreen} />
        <Stack.Screen name="MyList" component={MyListScreen} />
        <Stack.Screen name="History" component={HistoryScreen} />
        <Stack.Screen name="Profile" component={ProfileScreen} />
        <Stack.Screen name="NotificationCenter" component={NotificationCenterScreen} />
        <Stack.Screen name="Settings" component={SettingsScreen} />
      </Stack.Navigator>
    </NavigationContainer>
    <ThemedDialogHost />
    {showSplash && <AnimatedSplash onFinish={() => setShowSplash(false)} />}
    </>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider><Root /></ThemeProvider>
    </QueryClientProvider>
  );
}
