import React, { useEffect, useState } from 'react';
import { showDialog } from '../components/ThemedDialog';
import { View, Text, ScrollView, Pressable, Image, StyleSheet, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { movieService } from '../api/movieService';
import { useTheme } from '../context/ThemeContext';
import { tokens } from '../theme';
import { ErrorState, PosterCard, SectionHeader, Chip, RatingBadge, Skeleton, PressableScale } from '../components/ui';
import { store } from '../storage/store';
import { startDownload } from '../storage/downloads';
import { shareTitle } from '../shareTitle';
import { QUALITY_OPTIONS, type ProgressEntry, type QualityPreference } from '../types';

const AVATAR_COLORS = ['#2E7CF6', '#7C4DFF', '#E53935', '#00897B', '#FB8C00', '#3949AB'];
function avatarColor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function DetailsSkeleton() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Skeleton width="100%" height={380} radius={0} />
      <View style={{ padding: tokens.screenPad, gap: 12 }}>
        <Skeleton width="70%" height={28} radius={7} />
        <Skeleton width="55%" height={14} radius={6} />
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
          <Skeleton width="48%" height={52} radius={999} />
          <Skeleton width="48%" height={52} radius={999} />
        </View>
        <Skeleton width="100%" height={14} radius={6} style={{ marginTop: 10 }} />
        <Skeleton width="92%" height={14} radius={6} />
        <Skeleton width="60%" height={14} radius={6} />
      </View>
    </View>
  );
}

export default function DetailsScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const { id, downloadKind } = route.params;
  const detail = useQuery({ queryKey: ['detail', id], queryFn: () => movieService.detail(id) });
  const [season, setSeason] = useState<number | null>(null);
  const [inList, setInList] = useState(false);
  const [resume, setResume] = useState<ProgressEntry | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [quality, setQuality] = useState<QualityPreference>('auto');
  const [descExpanded, setDescExpanded] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [seasonOpen, setSeasonOpen] = useState(false);

  useEffect(() => {
    store.getMyList().then((l) => setInList(l.some((x) => x.id === id)));
    store.getProgress().then((l) => setResume(l.filter((x) => x.id === id).sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null));
    store.getQuality().then(setQuality).catch(() => {});
  }, [id]);

  if (detail.isLoading) return <DetailsSkeleton />;
  if (detail.isError || !detail.data) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="Could not load this title." onRetry={() => detail.refetch()} /></View>;
  const d = detail.data;
  const seasons = (d.seasons ?? []).filter((s) => s.maxEpisode > 0);
  const activeSeason = season ?? seasons.find((s) => s.season > 0)?.season ?? seasons[0]?.season ?? 0;
  const maxEpisode = seasons.find((s) => s.season === activeSeason)?.maxEpisode ?? 0;
  const firstSeason = seasons.find((s) => s.season > 0)?.season ?? seasons[0]?.season ?? 1;
  const duration = d.duration && d.duration !== '0' ? d.duration : '';
  const meta = [d.year, duration, d.contentRating, d.country, d.isSeries ? 'Series' : 'Movie']
    .filter(Boolean).join('  •  ');

  const pickQuality = (q: QualityPreference) => { setQuality(q); store.setQuality(q).catch(() => {}); };
  const play = (s = 0, e = 0, resumeSec = 0) => navigation.navigate('Player', {
    id: d.id, detailPath: d.detailPath, title: d.title, cover: d.cover,
    isSeries: d.isSeries, season: s, episode: e, maxEpisode, resumeSec,
    preferredQuality: quality, downloadKind: downloadKind ?? (d.isSeries ? 'series' : 'movie'),
  });
  const download = async (s = 0, e = 0) => {
    setDownloading(true);
    try { showDialog('MaxMovies', await startDownload(d, s, e, downloadKind ?? (d.isSeries ? 'series' : 'movie'))); }
    catch { showDialog('MaxMovies', 'Download could not be started. Check your connection and retry.'); }
    finally { setDownloading(false); }
  };

  // Primary play target: resume point if there is one, else S1 E1 / movie start.
  const primary = resume
    ? { label: d.isSeries ? `Resume S${resume.season} E${resume.episode}` : `Resume ${Math.floor(resume.positionSec / 60)}m`,
        run: () => play(resume.season, resume.episode, resume.positionSec),
        dlSeason: resume.season, dlEpisode: resume.episode }
    : d.isSeries
      ? { label: `Play S${firstSeason} E1`, run: () => play(firstSeason, 1), dlSeason: firstSeason, dlEpisode: 1 }
      : { label: 'Watch Now', run: () => play(0, 0), dlSeason: 0, dlEpisode: 0 };

  const glassBtn = [styles.secondary, { borderColor: colors.glassBorder, backgroundColor: colors.glass }];

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Backdrop header */}
      <View>
        <Image source={{ uri: d.backdrop || d.cover }} style={{ width: '100%', height: 390, backgroundColor: colors.card }} resizeMode="cover" />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(4,10,24,0.05)' }]} />
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 140, backgroundColor: colors.scrim, opacity: 0.42 }} />
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 110, backgroundColor: colors.bg, opacity: 0.6 }} />
        <PressableScale onPress={() => navigation.goBack()} accessibilityLabel="Back"
          style={[styles.topBtn, { left: tokens.screenPad, backgroundColor: colors.badgeBg, borderColor: colors.glassBorder }]}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </PressableScale>
        <PressableScale onPress={() => shareTitle(d)} accessibilityLabel="Share" hitSlop={8}
          style={[styles.topBtn, { right: tokens.screenPad, backgroundColor: colors.badgeBg, borderColor: colors.glassBorder }]}>
          <Ionicons name="share-social-outline" size={21} color="#fff" />
        </PressableScale>
        <View style={{ position: 'absolute', bottom: 16, left: tokens.screenPad, right: tokens.screenPad }}>
          <Text style={{ color: '#fff', fontSize: 31, fontWeight: '900', lineHeight: 36 }} numberOfLines={3}>{d.title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 9 }}>
            <RatingBadge rating={d.rating} />
            {meta ? <Text style={{ color: '#C9D6EA', fontSize: 13, flexShrink: 1 }}>{meta}</Text> : null}
          </View>
        </View>
      </View>

      <View style={{ paddingHorizontal: tokens.screenPad, paddingTop: 16 }}>
        {/* Play full-width (Netflix minimal) */}
        <PressableScale onPress={primary.run} style={[styles.primary, { backgroundColor: colors.accent }]}>
          <Ionicons name="play" size={20} color={colors.onAccent} />
          <Text style={styles.primaryText}>{primary.label}</Text>
        </PressableScale>
        {resume && !d.isSeries ? (
          <PressableScale onPress={() => play(0, 0)} style={{ alignSelf: 'flex-start', marginTop: 11 }}>
            <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13 }}>Watch from the beginning</Text>
          </PressableScale>
        ) : null}
        {/* Necessary actions only: icon row */}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
          {[
            { icon: inList ? 'checkmark' : 'add', label: 'My List', run: async () => setInList(await store.toggleMyList(d)) },
            { icon: 'download-outline', label: downloading ? 'Starting…' : 'Download', run: () => download(primary.dlSeason, primary.dlEpisode) },
            ...(d.trailerUrl ? [{ icon: 'videocam-outline', label: 'Trailer', run: () => navigation.navigate('Player', { title: `${d.title} — Trailer`, directUrl: d.trailerUrl }) }] : []),
            { icon: 'share-social-outline', label: 'Share', run: () => shareTitle(d) },
          ].map((a) => (
            <PressableScale key={a.label} onPress={a.run} style={{ alignItems: 'center', minWidth: 68, paddingVertical: 4 }}>
              <Ionicons name={a.icon as any} size={24} color={colors.text} />
              <Text style={{ color: colors.muted, fontSize: 11, fontWeight: '600', marginTop: 3 }}>{a.label}</Text>
            </PressableScale>
          ))}
        </View>

        {d.description ? <>
          <Text numberOfLines={descExpanded ? undefined : 4}
            style={{ color: colors.text, marginTop: 18, lineHeight: 21, fontSize: 14.5 }}>{d.description}</Text>
          {d.description.length > 220 ? (
            <PressableScale onPress={() => setDescExpanded(!descExpanded)} style={{ alignSelf: 'flex-start', marginTop: 5 }}>
              <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13 }}>{descExpanded ? 'Show less' : 'Read more'}</Text>
            </PressableScale>
          ) : null}
        </> : null}

        {d.genres?.length ? (
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: 14 }}>{d.genres.join('  •  ')}</Text>
        ) : null}

        <PressableScale onPress={() => setQualityOpen(!qualityOpen)} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 18, alignSelf: 'flex-start' }}>
          <Text style={{ color: colors.muted, fontSize: 13.5, fontWeight: '600' }}>
            Quality: {QUALITY_OPTIONS.find((o) => o.value === quality)?.label ?? 'Auto'}
          </Text>
          <Ionicons name={qualityOpen ? 'chevron-up' : 'chevron-forward'} size={15} color={colors.muted} />
        </PressableScale>
        {qualityOpen ? (
          <View style={{ marginTop: 10 }}>
            <View style={{ flexDirection: 'row', gap: 9, flexWrap: 'wrap' }}>
              {QUALITY_OPTIONS.map((o) => (
                <Chip key={String(o.value)} label={o.label} active={quality === o.value} onPress={() => pickQuality(o.value)} />
              ))}
            </View>
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 9, lineHeight: 17 }}>
              Remembered. Closest quality plays automatically if unavailable.
            </Text>
          </View>
        ) : null}

        {d.isSeries ? <>
          <Text style={[styles.heading, { color: colors.text }]}>Episodes</Text>
          <PressableScale onPress={() => setSeasonOpen(!seasonOpen)}
            style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18, backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>{activeSeason === 0 ? 'Specials' : `Season ${activeSeason}`}</Text>
            <Ionicons name={seasonOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
          </PressableScale>
          {seasonOpen ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 10 }}>
              {seasons.map((s) => (
                <Chip key={s.season} label={s.season === 0 ? 'Specials' : `Season ${s.season}`}
                  active={s.season === activeSeason} onPress={() => { setSeason(s.season); setSeasonOpen(false); }} />
              ))}
            </View>
          ) : null}
          <View style={{ marginTop: 14 }}>
            {maxEpisode ? Array.from({ length: maxEpisode }, (_, i) => i + 1).map((ep) => {
              const isResumeEp = resume?.season === activeSeason && resume?.episode === ep;
              return (
                <View key={ep} style={[styles.episode, {
                  backgroundColor: colors.glass,
                  borderColor: isResumeEp ? colors.accent : colors.glassBorder,
                }]}>
                  <Text style={{ color: colors.accent, fontWeight: '900', fontSize: 14, width: 38 }}>E{ep}</Text>
                  <Pressable style={{ flex: 1 }} onPress={() => play(activeSeason, ep)}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14.5 }}>Episode {ep}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>
                      {isResumeEp ? `Continue • ${Math.floor((resume?.positionSec ?? 0) / 60)}m in` : `Season ${activeSeason}`}
                    </Text>
                  </Pressable>
                  <PressableScale onPress={() => play(activeSeason, ep)} accessibilityLabel={`Play episode ${ep}`}>
                    <Ionicons name="play-circle" size={36} color={colors.accent} />
                  </PressableScale>
                  <PressableScale onPress={() => download(activeSeason, ep)} accessibilityLabel={`Download episode ${ep}`}
                    style={{ marginLeft: 12 }}>
                    <Ionicons name="download-outline" size={23} color={colors.muted} />
                  </PressableScale>
                </View>
              );
            }) : <Text style={{ color: colors.muted }}>No episodes listed for this season.</Text>}
          </View>
        </> : null}

        {d.cast?.length ? <>
          <Text style={[styles.heading, { color: colors.text }]}>Cast & Crew</Text>
          <FlatList horizontal data={d.cast.slice(0, 30)} keyExtractor={(c, i) => `${c.staffId}-${i}`}
            showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 16 }}
            renderItem={({ item }) => (
              <PressableScale style={{ width: 78, alignItems: 'center' }}
                onPress={() => navigation.navigate('CastProfile', { member: item, fromTitleId: d.id, fromTitle: d.title })}>
                {item.avatar
                  ? <Image source={{ uri: item.avatar }}
                      style={{ width: 66, height: 66, borderRadius: 33, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }} />
                  : <View style={{ width: 66, height: 66, borderRadius: 33, backgroundColor: avatarColor(item.name || '?'),
                      alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ color: '#fff', fontSize: 26, fontWeight: '900' }}>{(item.name || '?').trim().charAt(0).toUpperCase()}</Text>
                    </View>}
                <Text numberOfLines={2} style={{ color: colors.text, fontSize: 11, fontWeight: '700', textAlign: 'center', marginTop: 6, lineHeight: 14 }}>{item.name}</Text>
                {item.character ? <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10, marginTop: 1 }}>{item.character}</Text> : null}
              </PressableScale>)} />
        </> : null}
      </View>

      {d.related?.length ? <>
        <SectionHeader title="More Like This" />
        <FlatList horizontal data={d.related} keyExtractor={(i) => i.id} showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: tokens.railGap, paddingBottom: 26 }}
          renderItem={({ item }) => <PosterCard item={item}
            onPress={() => navigation.push('Details', { id: item.id, title: item.title })} />} />
      </> : <View style={{ height: 26 }} />}
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  topBtn: { position: 'absolute', top: 48, width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  primary: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingVertical: 15, borderRadius: 999 },
  primaryText: { color: '#fff', fontWeight: '900', fontSize: 15.5 },
  downloadBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingVertical: 15, borderRadius: 999, borderWidth: 1 },
  secondary: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 17, paddingVertical: 11, borderRadius: 999, borderWidth: 1 },
  heading: { fontSize: 19, fontWeight: '900', marginTop: 26, marginBottom: 12 },
  episode: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 15, paddingVertical: 13, borderRadius: tokens.radiusCard, borderWidth: 1, marginBottom: 10 },
});
