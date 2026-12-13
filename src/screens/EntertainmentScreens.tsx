import React, { useState } from 'react';
import { View, Text, ScrollView, Pressable, Image, TextInput, Linking, Alert, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { liveTvService } from '../api/liveTvService';
import { sportsService } from '../api/sportsService';
import { musicService } from '../api/musicService';
import { useTheme } from '../context/ThemeContext';
import { Loading, ErrorState, EmptyState, SectionHeader } from '../components/ui';

export function LiveTVScreen({ navigation }: any) {
  const { colors } = useTheme();
  const q = useQuery({ queryKey: ['liveTv'], queryFn: liveTvService.channels });
  if (q.isLoading) return <View style={{ flex: 1, backgroundColor: colors.bg }}><Loading label="Loading channels…" /></View>;
  if (q.isError) return <View style={{ flex: 1, backgroundColor: colors.bg }}><ErrorState message="Live TV is unavailable right now." onRetry={() => q.refetch()} /></View>;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: 56 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => q.refetch()} tintColor={colors.accent} />}>
      <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900' }}>Live TV</Text>
      {!q.data?.length ? <EmptyState message="No live channels returned right now." /> : q.data.map((c) => (
        <Pressable key={c.id} onPress={() => navigation.navigate('LivePlayer', { channel: c })}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 16, borderWidth: 1,
            backgroundColor: colors.card, borderColor: colors.border, marginTop: 12 }}>
          <Ionicons name="tv-outline" size={30} color={colors.accent} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>{c.name}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{(c.kind || 'stream').toUpperCase()}</Text>
          </View>
          <View style={{ backgroundColor: colors.live, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}>
            <Text style={{ color: '#fff', fontSize: 10, fontWeight: '900' }}>LIVE</Text></View>
        </Pressable>))}
    </ScrollView>
  );
}

export function LivePlayerScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const channel = route?.params?.channel ?? {};
  const url = typeof channel.url === 'string' ? channel.url : '';
  const kind = (channel.kind || '').toLowerCase();
  const isYouTube = kind.includes('youtube') || /youtube\.com|youtu\.be/.test(url);
  const isPlayable = /^https?:\/\//i.test(url);
  // Hooks must run unconditionally, before any early return.
  React.useEffect(() => {
    if (!isYouTube && isPlayable) {
      navigation.replace('Player', { title: String(channel.name ?? 'Live TV'), directUrl: url });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (isYouTube && url) {
    return <View style={{ flex: 1, padding: 24, justifyContent: 'center', backgroundColor: colors.bg }}>
      <Text style={{ fontSize: 20, fontWeight: '800', marginBottom: 10, color: colors.text }}>{channel.name}</Text>
      <Text style={{ marginBottom: 18, color: colors.muted }}>This channel is a YouTube source, so it opens in YouTube instead of the MaxMovies player.</Text>
      <Pressable onPress={() => Linking.openURL(url).catch(() => {})} style={{ backgroundColor: '#FF0000', padding: 14, borderRadius: 24, alignItems: 'center' }}>
        <Text style={{ color: '#fff', fontWeight: '800' }}>Open in YouTube</Text></Pressable>
    </View>;
  }
  if (!isPlayable) {
    return <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ErrorState message="This channel did not return a playable stream URL." onRetry={() => navigation.goBack()} /></View>;
  }
  return <Loading label={`Connecting to ${channel.name}…`} />;
}

export function SportsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const q = useQuery({ queryKey: ['sportsHome'], queryFn: sportsService.home });
  if (q.isLoading) return <View style={{ flex: 1, backgroundColor: colors.bg }}><Loading label="Loading sports…" /></View>;
  if (q.isError) return <View style={{ flex: 1, backgroundColor: colors.bg }}><ErrorState message="Sports is unavailable right now." onRetry={() => q.refetch()} /></View>;
  const d = q.data!;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 28 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => q.refetch()} tintColor={colors.accent} />}>
      <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900', paddingHorizontal: 16, paddingTop: 56 }}>Sports</Text>
      <SectionHeader title="Matches" />
      {!d.matches.length ? <Text style={{ color: colors.muted, paddingHorizontal: 16 }}>No matches returned right now.</Text>
        : d.matches.map((m) => (
          <Pressable key={m.id} onPress={() => navigation.navigate('SportsPlayer', { match: m })}
            style={{ marginHorizontal: 16, marginBottom: 10, padding: 14, borderRadius: 14, borderWidth: 1, backgroundColor: colors.card, borderColor: colors.border }}>
            <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 12 }}>{m.league} • {m.round}</Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
              <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }}>{m.team1?.name}</Text>
              <Text style={{ color: colors.text, fontWeight: '900' }}>{m.team1?.score || '-'} : {m.team2?.score || '-'}</Text>
              <Text style={{ color: colors.text, fontWeight: '700', flex: 1, textAlign: 'right' }}>{m.team2?.name}</Text>
            </View>
            <Text style={{ color: m.live ? colors.live : colors.muted, fontSize: 12, marginTop: 6, fontWeight: '700' }}>
              {m.live ? '● LIVE' : m.ended ? 'Ended' : new Date(m.startTime).toLocaleString()}</Text>
          </Pressable>))}
      {d.highlights.length ? <>
        <SectionHeader title="Highlights" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}>
          {d.highlights.map((c) => (
            <Pressable key={c.id} style={{ width: 200 }} onPress={() => navigation.navigate('SportsPlayer', { clip: c })}>
              <Image source={{ uri: c.cover }} style={{ width: 200, height: 112, borderRadius: 12, backgroundColor: colors.card }} />
              <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '600', fontSize: 12, marginTop: 6 }}>{c.title}</Text>
            </Pressable>))}
        </ScrollView>
      </> : null}
      {d.replays.length ? <>
        <SectionHeader title="Replays" />
        {d.replays.slice(0, 8).map((c) => (
          <Pressable key={`r-${c.id}`} onPress={() => navigation.navigate('SportsPlayer', { clip: c })}
            style={{ flexDirection: 'row', gap: 12, marginHorizontal: 16, marginBottom: 10, padding: 10, borderRadius: 14, borderWidth: 1, backgroundColor: colors.card, borderColor: colors.border }}>
            <Image source={{ uri: c.cover }} style={{ width: 96, height: 56, borderRadius: 10 }} />
            <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '600', flex: 1 }}>{c.title}</Text>
          </Pressable>))}
      </> : null}
    </ScrollView>
  );
}

export function SportsPlayerScreen({ route, navigation }: any) {
  const match = route?.params?.match;
  const clip = route?.params?.clip;
  const { colors } = useTheme();
  const q = useQuery({
    queryKey: ['sportsChannels', match?.id], enabled: !!match?.playPath,
    queryFn: () => sportsService.channels(match.playPath),
  });
  React.useEffect(() => {
    if (typeof clip?.url === 'string' && /^https?:\/\//i.test(clip.url)) {
      navigation.replace('Player', { title: String(clip.title ?? 'Sports clip'), directUrl: clip.url });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  React.useEffect(() => {
    if (!match || q.isLoading) return;
    const first = (Array.isArray(q.data) ? q.data : []).find((c: any) => typeof c?.url === 'string' && /^https?:\/\//i.test(c.url))
      || (typeof (q.data as any)?.url === 'string' && /^https?:\/\//i.test((q.data as any).url) ? q.data : null);
    if (first?.url) navigation.replace('Player', { title: `${match.team1?.name ?? 'Team'} vs ${match.team2?.name ?? 'Team'}`, directUrl: first.url });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, q.isLoading]);
  if (clip && typeof clip.url === 'string' && /^https?:\/\//i.test(clip.url)) return <Loading label="Opening clip…" />;
  if (clip) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="This clip did not return a playable stream URL." onRetry={() => navigation.goBack()} /></View>;
  if (q.isLoading) return <View style={{ flex: 1, backgroundColor: colors.bg }}><Loading label="Resolving match stream…" /></View>;
  return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="No stream source was returned for this match yet. It may not be live, or the source has expired."
      onRetry={() => q.refetch()} /></View>;
}

export function MusicScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [text, setText] = useState('music');
  const [keyword, setKeyword] = useState('music');
  React.useEffect(() => { const t = setTimeout(() => setKeyword(text.trim() || 'music'), 500); return () => clearTimeout(t); }, [text]);
  const q = useInfiniteQuery({
    queryKey: ['music', keyword],
    queryFn: ({ pageParam }) => musicService.search(keyword, pageParam),
    initialPageParam: 1, getNextPageParam: (last, pages) => (last.length ? pages.length + 1 : undefined),
  });
  const items = (q.data?.pages ?? []).flat();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 56 }}>
      <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900', paddingHorizontal: 16 }}>Music</Text>
      <TextInput value={text} onChangeText={setText} placeholder="Search music…" placeholderTextColor={colors.muted}
        style={{ margin: 16, paddingHorizontal: 16, paddingVertical: 13, borderRadius: 14, backgroundColor: colors.card,
          color: colors.text, borderWidth: 1, borderColor: colors.border }} />
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState message="Music search failed." onRetry={() => q.refetch()} />
        : !items.length ? <EmptyState message="No music found for that search." />
        : <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
            onScroll={({ nativeEvent }) => {
              const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
              if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 400 && q.hasNextPage) q.fetchNextPage();
            }} scrollEventThrottle={300}>
            {items.map((m) => (
              <Pressable key={m.id} onPress={() => navigation.navigate('Details', { id: m.id, title: m.title })}
                style={{ flexDirection: 'row', gap: 12, padding: 10, borderRadius: 14, borderWidth: 1, marginBottom: 10,
                  backgroundColor: colors.card, borderColor: colors.border, alignItems: 'center' }}>
                <Image source={{ uri: m.cover }} style={{ width: 58, height: 58, borderRadius: 10, backgroundColor: colors.surface }} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700' }}>{m.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{[m.artist, m.genre, m.releaseDate].filter(Boolean).join(' • ')}</Text>
                </View>
                <Ionicons name="play-circle" size={32} color={colors.accent} />
              </Pressable>))}
          </ScrollView>}
    </View>
  );
}
