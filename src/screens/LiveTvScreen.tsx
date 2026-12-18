import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, FlatList, Pressable, Image, TextInput, ScrollView, Linking,
  RefreshControl, ActivityIndicator, useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import {
  liveTvService, probeLiveChannels, isPlayableLiveUrl, LIVE_CATEGORY_ORDER,
} from '../api/liveTvService';
import { liveTvStore, type RecentLiveChannel } from '../storage/liveTv';
import { useTheme } from '../context/ThemeContext';
import { tokens } from '../theme';
import {
  ScreenHeader, Chip, EmptyState, ErrorState, Loading, OfflineBanner, PressableScale, Skeleton,
} from '../components/ui';
import type { LiveChannel, StreamSource } from '../types';
import { CachedImage } from '../components/CachedImage';
import { BrandHeader } from '../components/ui';
import { useOnline, useReconnect } from '../offline';

/** Ordered player sources for one channel: primary playlist first, then
 *  failover alternates. Any "|Header=value" suffix stays on the URL —
 *  the player's source builder parses it into request headers. */
function liveSources(channel: LiveChannel): StreamSource[] {
  return [channel.url, ...(channel.alternates ?? [])].map((url, i) => ({
    id: `${channel.id}-${i}`, url, label: 'Live', format: 'HLS', resolution: 0, size: 0,
  }));
}

// Live TV (Day 2): bundled catalogue merged with server channels, Kenya
// first. Channels are checked on the phone and only ones answering are
// shown in the grid; favourites/recently watched stay reachable even when
// a channel is not answering, clearly marked off air, so the user can
// retry it. Loading copy stays clean — no background mechanics in the UI.

type Filter = 'All' | 'Favourites' | 'Recent' | string;

function channelInitials(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return 'TV';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

// Deterministic blue-family tile colour per channel (no logo art exists
// for most channels, so the initials tile is the identity).
const TILE_COLOURS = ['#1D4ED8', '#2563EB', '#0E7490', '#0369A1', '#4338CA', '#1E40AF', '#0F766E', '#7C3AED'];
function tileColour(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return TILE_COLOURS[hash % TILE_COLOURS.length];
}

function ChannelCard({ channel, width, onAir, isFavourite, onPress, onToggleFavourite }: {
  channel: LiveChannel; width: number; onAir: boolean; isFavourite: boolean;
  onPress: () => void; onToggleFavourite: () => void;
}) {
  const { colors } = useTheme();
  const [logoFailed, setLogoFailed] = useState(false);
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={`Watch ${channel.name}${onAir ? ' live' : ' — not answering right now'}`}
      style={{
        width, padding: 14, borderRadius: tokens.radiusCard, borderWidth: 1,
        backgroundColor: colors.glass, borderColor: colors.glassBorder,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        {channel.logo && !logoFailed ? (
          <CachedImage uri={channel.logo} widthPx={180} contentFit="contain" recyclingKey={channel.id}
            style={{ width: 56, height: 56, borderRadius: 14, borderWidth: 1, borderColor: colors.glassBorder }} />
        ) : (
          <View style={{
            width: 52, height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
            backgroundColor: tileColour(channel.name),
          }}>
            <Text style={{ color: '#fff', fontSize: 17, fontWeight: '900' }}>{channelInitials(channel.name)}</Text>
          </View>
        )}
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <Pressable
            hitSlop={10}
            onPress={onToggleFavourite}
            accessibilityRole="button"
            accessibilityLabel={isFavourite ? `Remove ${channel.name} from favourites` : `Add ${channel.name} to favourites`}
            accessibilityState={{ selected: isFavourite }}>
            <Ionicons
              name={isFavourite ? 'heart' : 'heart-outline'}
              size={21}
              color={isFavourite ? colors.danger : colors.muted}
            />
          </Pressable>
          <View style={{
            backgroundColor: onAir ? colors.live : colors.surface,
            borderWidth: onAir ? 0 : 1, borderColor: colors.border,
            paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6,
          }}>
            <Text style={{ color: onAir ? '#fff' : colors.muted, fontSize: 9.5, fontWeight: '900' }}>
              {onAir ? '● LIVE' : 'OFF AIR'}
            </Text>
          </View>
        </View>
      </View>
      <Text numberOfLines={2} style={{ color: colors.text, fontSize: 14.5, fontWeight: '800', marginTop: 12, lineHeight: 18, minHeight: 36 }}>
        {channel.name}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 }}>
        <Ionicons name="play-circle" size={15} color={colors.accent} />
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11.5, flex: 1 }}>
          {channel.category ?? 'General'}{onAir ? ' · Live now' : ' · Not answering'}
        </Text>
      </View>
    </PressableScale>
  );
}

export function LiveTVScreen({ navigation }: any) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const columns = width >= 900 ? 4 : width >= 600 ? 3 : 2;
  const cardWidth = (width - tokens.screenPad * 2 - tokens.railGap * (columns - 1)) / columns;

  const [catalogue, setCatalogue] = useState<LiveChannel[]>([]);
  const [onAirChannels, setOnAirChannels] = useState<LiveChannel[]>([]);
  const [phase, setPhase] = useState<'loading' | 'checking' | 'done'>('loading');
  const [allFailed, setAllFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<Filter>('All');
  const [query, setQuery] = useState('');
  const [favourites, setFavourites] = useState<string[]>([]);
  const [recent, setRecent] = useState<RecentLiveChannel[]>([]);
  const loadGen = useRef(0);
  const online = useOnline();

  const load = useCallback(async (force: boolean) => {
    const gen = loadGen.current + 1;
    loadGen.current = gen;
    const isCurrent = () => loadGen.current === gen;
    if (force) setRefreshing(true);
    try {
      const { channels } = await liveTvService.catalogue();
      if (!isCurrent()) return;
      setCatalogue(channels);
      setPhase('checking');
      const result = await probeLiveChannels(channels, {
        force,
        onProgress: (confirmed) => { if (isCurrent()) setOnAirChannels(confirmed); },
      });
      if (!isCurrent()) return;
      setOnAirChannels(result.channels);
      setAllFailed(result.allFailed);
      setPhase('done');
    } catch {
      // catalogue() already falls back to the bundled list on server
      // failure; reaching here means something unexpected — keep whatever
      // is on screen rather than blanking the tab.
      if (isCurrent()) setPhase('done');
    } finally {
      if (isCurrent()) setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(false); }, [load]);
  useReconnect(online, () => load(true));
  // Favourites/recent can change in the player flow or another visit.
  useFocusEffect(useCallback(() => {
    liveTvStore.getFavourites().then(setFavourites).catch(() => {});
    liveTvStore.getRecent().then(setRecent).catch(() => {});
  }, []));

  const onAirIds = useMemo(() => new Set(onAirChannels.map((c) => c.id)), [onAirChannels]);
  const byId = useMemo(() => new Map(catalogue.map((c) => [c.id, c])), [catalogue]);
  // A favourite/recent channel is "on air" if confirmed, or while checking
  // is still running / could not run — only a finished check that did not
  // confirm it earns the OFF AIR mark.
  const isOnAir = useCallback(
    (c: LiveChannel) => phase !== 'done' || allFailed || onAirIds.has(c.id),
    [phase, allFailed, onAirIds],
  );

  const favouriteChannels = useMemo(
    () => favourites.map((id) => byId.get(id)).filter((c): c is LiveChannel => !!c),
    [favourites, byId],
  );
  const recentChannels = useMemo(
    () => recent.map((r) => byId.get(r.id)).filter((c): c is LiveChannel => !!c),
    [recent, byId],
  );
  const categories = useMemo(
    () => LIVE_CATEGORY_ORDER.filter((cat) => catalogue.some((c) => c.category === cat)),
    [catalogue],
  );

  const visible = useMemo(() => {
    let list: LiveChannel[];
    if (filter === 'Favourites') list = favouriteChannels;
    else if (filter === 'Recent') list = recentChannels;
    else if (filter === 'All') list = onAirChannels;
    else list = onAirChannels.filter((c) => c.category === filter);
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((c) =>
        c.name.toLowerCase().includes(q) || (c.category ?? '').toLowerCase().includes(q));
    }
    return list;
  }, [filter, favouriteChannels, recentChannels, onAirChannels, query]);

  const openChannel = useCallback((channel: LiveChannel) => {
    liveTvStore.recordRecent(channel.id).then(setRecent).catch(() => {});
    navigation.navigate('Player', {
      title: channel.name,
      directUrl: channel.url,
      directSources: liveSources(channel),
      live: true,
      liveCategory: channel.category,
      liveChannelId: channel.id,
      cover: channel.logo,
    });
  }, [navigation]);

  const toggleFavourite = useCallback((channel: LiveChannel) => {
    setFavourites((prev) => (prev.includes(channel.id)
      ? prev.filter((id) => id !== channel.id)
      : [channel.id, ...prev]));
    liveTvStore.toggleFavourite(channel.id)
      .then(() => liveTvStore.getFavourites())
      .then(setFavourites)
      .catch(() => {});
  }, []);

  const subtitle = phase === 'done' && !allFailed
    ? `${onAirChannels.length} channels on air`
    : phase === 'done'
      ? `${catalogue.length} channels`
      : 'Finding channels on air…';

  const showRecentRow = filter === 'All' && !query.trim() && recentChannels.length > 0;
  const initialLoading = phase !== 'done' && onAirChannels.length === 0 && !catalogue.length;
  const checkingEmpty = phase === 'checking' && onAirChannels.length === 0 && catalogue.length > 0;

  const listHeader = (
    <View style={{ paddingTop: 4 }}>
      {allFailed && phase === 'done' ? (
        <View style={{
          flexDirection: 'row', gap: 10, alignItems: 'center', marginBottom: 14,
          padding: 13, borderRadius: tokens.radiusCard, borderWidth: 1,
          backgroundColor: colors.glass, borderColor: colors.glassBorder,
        }}>
          <Ionicons name="cloud-offline-outline" size={22} color={colors.muted} />
          <Text style={{ color: colors.muted, flex: 1, lineHeight: 18, fontSize: 12.5 }}>
            We couldn&apos;t check which channels are on air. Showing all channels — some may not play.
            Pull down to try again.
          </Text>
        </View>
      ) : null}
      {showRecentRow ? (
        <View style={{ marginBottom: 18 }}>
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: '900', marginBottom: 10 }}>
            Recently watched
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
            {recentChannels.map((channel) => (
              <PressableScale
                key={channel.id}
                onPress={() => openChannel(channel)}
                accessibilityLabel={`Watch ${channel.name} again`}
                style={{
                  width: 150, padding: 12, borderRadius: tokens.radiusCard, borderWidth: 1,
                  backgroundColor: colors.glass, borderColor: colors.glassBorder,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  {channel.logo ? (
                    <CachedImage uri={channel.logo} widthPx={140} contentFit="contain" recyclingKey={channel.id}
                      style={{ width: 42, height: 42, borderRadius: 11, borderWidth: 1, borderColor: colors.glassBorder }} />
                  ) : (
                    <View style={{
                      width: 42, height: 42, borderRadius: 11, alignItems: 'center', justifyContent: 'center',
                      backgroundColor: tileColour(channel.name),
                    }}>
                      <Text style={{ color: '#fff', fontSize: 14, fontWeight: '900' }}>{channelInitials(channel.name)}</Text>
                    </View>
                  )}
                  <View style={{
                    backgroundColor: isOnAir(channel) ? colors.live : colors.surface,
                    borderWidth: isOnAir(channel) ? 0 : 1, borderColor: colors.border,
                    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6,
                  }}>
                    <Text style={{ color: isOnAir(channel) ? '#fff' : colors.muted, fontSize: 9, fontWeight: '900' }}>
                      {isOnAir(channel) ? '● LIVE' : 'OFF AIR'}
                    </Text>
                  </View>
                </View>
                <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '800', fontSize: 13, marginTop: 9, lineHeight: 16, minHeight: 32 }}>
                  {channel.name}
                </Text>
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>
                  {channel.category ?? 'General'}
                </Text>
              </PressableScale>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );

  const emptyState = () => {
    if (initialLoading || checkingEmpty) return null;
    if (query.trim()) {
      return <EmptyState
        icon="search-outline"
        message={`No channels match “${query.trim()}”.`}
        actionLabel="Clear search"
        onAction={() => setQuery('')}
      />;
    }
    if (filter === 'Favourites') {
      return <EmptyState
        icon="heart-outline"
        message="No favourite channels yet. Tap the heart on any channel to keep it here."
        actionLabel="Browse all channels"
        onAction={() => setFilter('All')}
      />;
    }
    if (filter === 'Recent') {
      return <EmptyState
        icon="time-outline"
        message="Channels you watch will appear here."
        actionLabel="Browse all channels"
        onAction={() => setFilter('All')}
      />;
    }
    if (filter !== 'All') {
      return <EmptyState
        icon="tv-outline"
        message={`No ${filter} channels are on air right now.`}
        actionLabel="Show all channels"
        onAction={() => setFilter('All')}
      />;
    }
    return <EmptyState
      icon="tv-outline"
      message="No channels are on air right now. Pull down to check again."
    />;
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Live TV" subtitle={subtitle} navigation={navigation} />
      {online === false ? <OfflineBanner message="No internet connection. Channels are listed, but live streams need internet." /> : null}
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 9,
        marginHorizontal: tokens.screenPad, paddingHorizontal: 14, paddingVertical: 11,
        borderRadius: 14, borderWidth: 1,
        backgroundColor: colors.glass, borderColor: colors.glassBorder,
      }}>
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search channels…"
          placeholderTextColor={colors.muted}
          returnKeyType="search"
          style={{ flex: 1, color: colors.text, fontSize: 15, padding: 0 }}
        />
        {query ? (
          <Pressable hitSlop={10} onPress={() => setQuery('')} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={19} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, flexShrink: 0, height: 64 }}
        contentContainerStyle={{ paddingHorizontal: tokens.screenPad, paddingVertical: 13, gap: 8, alignItems: 'center' }}>
        <Chip label="All" active={filter === 'All'} onPress={() => setFilter('All')} />
        {favourites.length ? (
          <Chip label="Favourites" icon="heart" active={filter === 'Favourites'} onPress={() => setFilter('Favourites')} />
        ) : null}
        {recent.length ? (
          <Chip label="Recent" icon="time-outline" active={filter === 'Recent'} onPress={() => setFilter('Recent')} />
        ) : null}
        {categories.map((cat) => (
          <Chip key={cat} label={cat} active={filter === cat} onPress={() => setFilter(cat)} />
        ))}
      </ScrollView>

      {phase === 'checking' && onAirChannels.length > 0 ? (
        <View style={{
          flexDirection: 'row', alignItems: 'center', gap: 8, height: 30,
          paddingHorizontal: tokens.screenPad, flexShrink: 0,
        }}>
          <ActivityIndicator color={colors.accent} size="small" />
          <Text style={{ color: colors.muted, fontSize: 12.5 }}>Updating channel list…</Text>
        </View>
      ) : null}
      {initialLoading || checkingEmpty ? (
        <View style={{ paddingHorizontal: tokens.screenPad }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <ActivityIndicator color={colors.accent} size="small" />
            <Text style={{ color: colors.muted, fontSize: 12.5 }}>Loading channels…</Text>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: tokens.railGap }}>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} width={cardWidth} height={132} radius={tokens.radiusCard} />
            ))}
          </View>
        </View>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          key={`cols-${columns}`}
          data={visible}
          numColumns={columns}
          keyExtractor={(c) => c.id}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={emptyState}
          columnWrapperStyle={columns > 1 ? { gap: tokens.railGap } : undefined}
          contentContainerStyle={{ paddingHorizontal: tokens.screenPad, paddingBottom: 30, gap: tokens.railGap }}
          refreshControl={(
            <RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={colors.accent} />
          )}
          renderItem={({ item }) => (
            <ChannelCard
              channel={item}
              width={cardWidth}
              onAir={isOnAir(item)}
              isFavourite={favourites.includes(item.id)}
              onPress={() => openChannel(item)}
              onToggleFavourite={() => toggleFavourite(item)}
            />
          )}
        />
      )}
    </View>
  );
}

/** Legacy entry (Home rail / older links): resolves one channel into the
 *  shared Player in live mode. YouTube sources stay honest — they open in
 *  YouTube instead of pretending to play in-app. */
export function LivePlayerScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const channel: LiveChannel = route?.params?.channel ?? {};
  const url = typeof channel.url === 'string' ? channel.url : '';
  const kind = (channel.kind || '').toLowerCase();
  const isYouTube = kind.includes('youtube') || /youtube\.com|youtu\.be/i.test(url);
  const isPlayable = isPlayableLiveUrl(url, kind || 'hls') || /^https:\/\/[^|]+\.mp4(\?|$)/i.test(url);

  useEffect(() => {
    if (!isYouTube && isPlayable) {
      if (channel.id) liveTvStore.recordRecent(channel.id).catch(() => {});
      navigation.replace('Player', {
        title: String(channel.name ?? 'Live TV'),
        directUrl: url,
        directSources: liveSources({ ...channel, url }),
        live: true,
        liveCategory: channel.category,
      liveChannelId: channel.id,
        cover: channel.logo,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isYouTube && url) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <BrandHeader navigation={navigation} />
        <View style={{ flex: 1, padding: 24, justifyContent: 'center' }}>
        {channel.logo ? <CachedImage uri={channel.logo} widthPx={240} contentFit="contain"
          style={{ width: 84, height: 84, borderRadius: 20, marginBottom: 16, borderWidth: 1, borderColor: colors.glassBorder }} /> : null}
        <Text style={{ fontSize: 22, fontWeight: '900', marginBottom: 10, color: colors.text }}>{channel.name}</Text>
        <Text style={{ marginBottom: 18, color: colors.muted, lineHeight: 20 }}>
          This channel is a YouTube source, so it opens in YouTube instead of the MaxMovies player.
        </Text>
        <Pressable
          onPress={() => Linking.openURL(url).catch(() => {})}
          style={{ backgroundColor: '#FF0000', padding: 14, borderRadius: 24, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '800' }}>Open in YouTube</Text>
        </Pressable>
        <Pressable onPress={() => navigation.goBack()} style={{ padding: 14, alignItems: 'center' }}>
          <Text style={{ color: colors.accent, fontWeight: '700' }}>Back to channels</Text>
        </Pressable>
        </View>
      </View>
    );
  }
  if (!isPlayable) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <BrandHeader navigation={navigation} />
        <ErrorState message="This channel did not return a playable stream URL." onRetry={() => navigation.goBack()} />
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <BrandHeader navigation={navigation} />
      <Loading label={`Connecting to ${channel.name}…`} />
    </View>
  );
}
