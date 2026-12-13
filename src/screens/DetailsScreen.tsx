import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, Image, Alert, StyleSheet, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { movieService } from '../api/movieService';
import { useTheme } from '../context/ThemeContext';
import { Loading, ErrorState, PosterCard, SectionHeader } from '../components/ui';
import { store } from '../storage/store';
import { startDownload } from '../storage/downloads';
import type { ProgressEntry } from '../types';

export default function DetailsScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const { id } = route.params;
  const detail = useQuery({ queryKey: ['detail', id], queryFn: () => movieService.detail(id) });
  const [season, setSeason] = useState<number | null>(null);
  const [inList, setInList] = useState(false);
  const [resume, setResume] = useState<ProgressEntry | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    store.getMyList().then((l) => setInList(l.some((x) => x.id === id)));
    store.getProgress().then((l) => setResume(l.filter((x) => x.id === id).sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null));
  }, [id]);

  if (detail.isLoading) return <View style={{ flex: 1, backgroundColor: colors.bg }}><Loading label="Loading details…" /></View>;
  if (detail.isError || !detail.data) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="Could not load this title." onRetry={() => detail.refetch()} /></View>;
  const d = detail.data;
  const seasons = (d.seasons ?? []).filter((s) => s.maxEpisode > 0);
  const activeSeason = season ?? seasons.find((s) => s.season > 0)?.season ?? seasons[0]?.season ?? 0;
  const maxEpisode = seasons.find((s) => s.season === activeSeason)?.maxEpisode ?? 0;

  const play = (s = 0, e = 0, resumeSec = 0) => navigation.navigate('Player', {
    id: d.id, detailPath: d.detailPath, title: d.title, cover: d.cover,
    isSeries: d.isSeries, season: s, episode: e, maxEpisode, resumeSec,
  });
  const download = async (s = 0, e = 0) => {
    setDownloading(true);
    try { Alert.alert('MaxMovies', await startDownload(d, s, e)); }
    catch { Alert.alert('MaxMovies', 'Download could not be started. Check your connection and retry.'); }
    finally { setDownloading(false); }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }}>
      <View>
        <Image source={{ uri: d.backdrop || d.cover }} style={{ width: '100%', height: 300, backgroundColor: colors.card }} resizeMode="cover" />
        <Pressable onPress={() => navigation.goBack()} style={styles.back}>
          <Ionicons name="arrow-back" size={24} color="#fff" /></Pressable>
      </View>
      <View style={{ padding: 16 }}>
        <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900' }}>{d.title}</Text>
        <Text style={{ color: colors.muted, marginTop: 6 }}>
          {[d.year, d.country, d.contentRating, d.rating && d.rating !== '0' ? `★ ${d.rating}` : '',
            d.isSeries ? 'Series' : 'Movie'].filter(Boolean).join('  •  ')}
        </Text>
        {d.genres?.length ? <Text style={{ color: colors.accent, marginTop: 4, fontWeight: '600' }}>{d.genres.join(' • ')}</Text> : null}
        {d.description ? <Text style={{ color: colors.text, marginTop: 12, lineHeight: 21 }}>{d.description}</Text> : null}

        <View style={{ flexDirection: 'row', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
          {!d.isSeries ? <>
            <Pressable onPress={() => play(0, 0)} style={[styles.primary, { backgroundColor: colors.accent }]}>
              <Ionicons name="play" size={20} color="#fff" /><Text style={styles.primaryText}>Watch Now</Text></Pressable>
            {resume ? <Pressable onPress={() => play(resume.season, resume.episode, resume.positionSec)}
              style={[styles.secondary, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Resume {Math.floor(resume.positionSec / 60)}m</Text></Pressable> : null}
            <Pressable disabled={downloading} onPress={() => download(0, 0)}
              style={[styles.secondary, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <Ionicons name="download-outline" size={18} color={colors.text} />
              <Text style={{ color: colors.text, fontWeight: '700' }}>{downloading ? 'Starting…' : 'Download'}</Text></Pressable>
          </> : resume ? (
            <Pressable onPress={() => play(resume.season, resume.episode, resume.positionSec)}
              style={[styles.primary, { backgroundColor: colors.accent }]}>
              <Ionicons name="play" size={20} color="#fff" />
              <Text style={styles.primaryText}>Resume S{resume.season} E{resume.episode}</Text></Pressable>
          ) : null}
          <Pressable onPress={async () => setInList(await store.toggleMyList(d))}
            style={[styles.secondary, { borderColor: colors.border, backgroundColor: colors.card }]}>
            <Ionicons name={inList ? 'checkmark' : 'add'} size={18} color={colors.text} />
            <Text style={{ color: colors.text, fontWeight: '700' }}>{inList ? 'In My List' : 'My List'}</Text></Pressable>
          {d.trailerUrl ? <Pressable onPress={() => navigation.navigate('Player', { title: `${d.title} — Trailer`, directUrl: d.trailerUrl })}
            style={[styles.secondary, { borderColor: colors.border, backgroundColor: colors.card }]}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>Trailer</Text></Pressable> : null}
        </View>

        {d.isSeries ? <>
          <Text style={[styles.heading, { color: colors.text }]}>Seasons</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
            {seasons.map((s) => (
              <Pressable key={s.season} onPress={() => setSeason(s.season)}
                style={[styles.chip, { backgroundColor: s.season === activeSeason ? colors.accent : colors.card, borderColor: colors.border }]}>
                <Text style={{ color: s.season === activeSeason ? '#fff' : colors.text, fontWeight: '800' }}>
                  {s.season === 0 ? 'Specials' : `Season ${s.season}`}</Text>
              </Pressable>))}
          </ScrollView>
          <Text style={[styles.heading, { color: colors.text }]}>Episodes</Text>
          {maxEpisode ? Array.from({ length: maxEpisode }, (_, i) => i + 1).map((ep) => (
            <View key={ep} style={[styles.episode, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Pressable style={{ flex: 1 }} onPress={() => play(activeSeason, ep)}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>Episode {ep}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>Season {activeSeason}</Text>
              </Pressable>
              <Pressable onPress={() => play(activeSeason, ep)}><Ionicons name="play-circle" size={34} color={colors.accent} /></Pressable>
              <Pressable onPress={() => download(activeSeason, ep)} style={{ marginLeft: 12 }}>
                <Ionicons name="download-outline" size={24} color={colors.muted} /></Pressable>
            </View>
          )) : <Text style={{ color: colors.muted }}>No episodes listed for this season.</Text>}
        </> : null}

        {d.cast?.length ? <>
          <Text style={[styles.heading, { color: colors.text }]}>Cast & Crew</Text>
          <FlatList horizontal data={d.cast.slice(0, 30)} keyExtractor={(c, i) => `${c.staffId}-${i}`}
            showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14 }}
            renderItem={({ item }) => (
              <Pressable style={{ width: 76, alignItems: 'center' }}
                onPress={() => navigation.navigate('CastProfile', { member: item, fromTitleId: d.id, fromTitle: d.title })}>
                {item.avatar ? <Image source={{ uri: item.avatar }} style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: colors.card }} />
                  : <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: colors.card }} />}
                <Text numberOfLines={2} style={{ color: colors.text, fontSize: 11, fontWeight: '600', textAlign: 'center', marginTop: 5 }}>{item.name}</Text>
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10 }}>{item.character}</Text>
              </Pressable>)} />
        </> : null}
      </View>

      {d.related?.length ? <>
        <SectionHeader title="More Like This" />
        <FlatList horizontal data={d.related} keyExtractor={(i) => i.id} showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 12, paddingBottom: 24 }}
          renderItem={({ item }) => <PosterCard item={item}
            onPress={() => navigation.push('Details', { id: item.id, title: item.title })} />} />
      </> : <View style={{ height: 24 }} />}
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  back: { position: 'absolute', top: 48, left: 16, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 20, padding: 8 },
  primary: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 20, paddingVertical: 13, borderRadius: 26 },
  primaryText: { color: '#fff', fontWeight: '900', fontSize: 15 },
  secondary: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 26, borderWidth: 1 },
  heading: { fontSize: 18, fontWeight: '900', marginTop: 24, marginBottom: 12 },
  chip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, borderWidth: 1 },
  episode: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 14, borderWidth: 1, marginBottom: 10 },
});
