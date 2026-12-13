import React, { useEffect } from 'react';
import { Alert, Linking } from 'react-native';
import { NavigationContainer, DarkTheme, DefaultTheme } from '@react-navigation/native';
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
import { LiveTVScreen, LivePlayerScreen, SportsScreen, SportsPlayerScreen, MusicScreen } from './src/screens/EntertainmentScreens';
import { NovelsScreen, NovelChaptersScreen, ReaderScreen, NewsScreen, NewsArticleScreen } from './src/screens/ReadingScreens';
import { MyListScreen, HistoryScreen, DownloadsScreen, ProfileScreen, SettingsScreen } from './src/screens/LibraryScreens';
import { updateService } from './src/api/updateService';
import type { RootStackParamList } from './src/navigation';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator();
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5 * 60 * 1000 } } });

function Tabs() {
  const { colors } = useTheme();
  return (
    <Tab.Navigator screenOptions={({ route }) => ({
      headerShown: false,
      tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
      tabBarActiveTintColor: colors.accent, tabBarInactiveTintColor: colors.muted,
      tabBarIcon: ({ color, size }) => {
        const icons: Record<string, string> = { Home: 'home', Movies: 'film', Live: 'radio', Sports: 'football', Library: 'person' };
        return <Ionicons name={(icons[route.name] ?? 'ellipse') as any} size={size} color={color} />;
      },
    })}>
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Movies" component={CatalogScreen} initialParams={{ kind: 'movies' }} />
      <Tab.Screen name="Live" component={LiveTVScreen} options={{ title: 'Live TV' }} />
      <Tab.Screen name="Sports" component={SportsScreen} />
      <Tab.Screen name="Library" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

function Root() {
  const { colors, isDark } = useTheme();
  useEffect(() => {
    updateService.check().then((u) => {
      if (u.available && u.url) Alert.alert('Update available', `MaxMovies v${u.version} is available.`, [
        { text: 'Later', style: 'cancel' }, { text: 'Update', onPress: () => Linking.openURL(u.url) }]);
    }).catch(() => {});
  }, []);
  const navTheme = isDark
    ? { ...DarkTheme, colors: { ...DarkTheme.colors, background: colors.bg, card: colors.surface, text: colors.text, border: colors.border, primary: colors.accent } }
    : { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.bg, card: colors.surface, text: colors.text, border: colors.border, primary: colors.accent } };
  return (
    <NavigationContainer theme={navTheme}>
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
        <Stack.Screen name="SportsPlayer" component={SportsPlayerScreen} />
        <Stack.Screen name="Music" component={MusicScreen} />
        <Stack.Screen name="Novels" component={NovelsScreen} />
        <Stack.Screen name="NovelChapters" component={NovelChaptersScreen} />
        <Stack.Screen name="Reader" component={ReaderScreen} />
        <Stack.Screen name="News" component={NewsScreen} />
        <Stack.Screen name="NewsArticle" component={NewsArticleScreen} />
        <Stack.Screen name="Downloads" component={DownloadsScreen} />
        <Stack.Screen name="MyList" component={MyListScreen} />
        <Stack.Screen name="History" component={HistoryScreen} />
        <Stack.Screen name="Profile" component={ProfileScreen} />
        <Stack.Screen name="Settings" component={SettingsScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider><Root /></ThemeProvider>
    </QueryClientProvider>
  );
}
