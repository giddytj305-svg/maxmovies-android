import React, { useEffect, useState } from 'react';
import { showDialog } from '../components/ThemedDialog';
import { View, Text, ScrollView, Pressable, Image, StyleSheet, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { movieService } from '../api/movieService';
import { homeService } from '../api/homeService';
import { blackShowsService } from '../api/blackShowsService';
import { CachedImage } from '../components/CachedImage';
import { useTheme } from '../context/ThemeContext';
import { tokens } from '../theme';
import {
  ErrorState, PosterCard, Chip, Skeleton, PressableScale, Rail,
  NotificationBellButton, ProfileAvatarButton,
} from '../components/ui';
import { store } from '../storage/store';
import { startDownload, getCompletedDownloadKeys, completedDownloadKey, onDownloadsChanged } from '../storage/downloads';
import { shareTitle } from '../shareTitle';
import { QUALITY_OPTIONS, type ProgressEntry, type QualityPreference } from '../types';

// Details page restyled to Max's mockup (2026-12-18): backdrop hero with
// brand bar, back/share circles, title + rating/year/genre meta, HD /
// runtime / age row, Watch Now + Trailer pills, Download / My List /
// Share pills, synopsis with blue rule + More, genre | Quality | settings
// row, Cast & Crew circles, More Like This cards. Season/episode parts
// retained for series. Vector icons only, no emojis, his icon retained.
// No dark cover over artwork (Max 2026-12-17): text shadow only.

const AVATAR_COLORS = ['#2E7CF6', '#7C4DFF', '#E53935', '#00897B', '#FB8C00', '#3949AB'];
function avatarColor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/** "114" / "114 min" -> "1h 54m"; already-formatted values pass through. */
function formatDuration(raw?: string): string {
  const v = (raw ?? '').trim();
  if (!v || v === '0') return '';
  const mins = Number(v.replace(/[^0-9.]/g, ''));
  if (/^\d+(\.\d+)?\s*(min|m)?$/i.test(v) && mins > 0) {
    const total = Math.round(mins);
    return total >= 60 ? `${Math.floor(total / 60)}h ${total % 60}m` : `${total}m`;
  }
  return v;
}

function DetailsSkeleton() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Skeleton width="100%" height={460} radius={0} />
      <View style={{ padding: tokens.screenPad, gap: 12 }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Skeleton width="54%" height={54} radius={999} />
          <Skeleton width="42%" height={54} radius={999} />
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Skeleton width="31%" height={50} radius={999} />
          <Skeleton width="31%" height={50} radius={999} />
          <Skeleton width="31%" height={50} radius={999} />
        </View>
        <Skeleton width="100%" height={14} radius={6} style={{ marginTop: 8 }} />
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
  // For You (v1.2.0): movies + series mixed from many Home categories,
  // arranged as Home-style rails after Cast & Crew. Real API data only.
  const forYouHome = useQuery({ queryKey: ['home'], queryFn: homeService.home, staleTime: 30 * 60 * 1000 });
  const forYouTrending = useQuery({ queryKey: ['trending', 1], queryFn: () => movieService.trending(1, 20), staleTime: 30 * 60 * 1000 });
  // Must-watch Black Shows (v1.3.0): curated Black-led series resolved
  // through real API search, exact-title matches only, cached 12h.
  const blackShows = useQuery({
    queryKey: ['must-watch-black-shows'], queryFn: blackShowsService.mustWatch,
    staleTime: 12 * 60 * 60 * 1000,
  });
  const [season, setSeason] = useState<number | null>(null);
  const [inList, setInList] = useState(false);
  const [resume, setResume] = useState<ProgressEntry | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadedKeys, setDownloadedKeys] = useState<Set<string>>(new Set());
  const [quality, setQuality] = useState<QualityPreference>('auto');
  const [descExpanded, setDescExpanded] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [seasonOpen, setSeasonOpen] = useState(false);
  const [castExpanded, setCastExpanded] = useState(false);
  const [relatedExpanded, setRelatedExpanded] = useState(false);

  useEffect(() => {
    store.getMyList().then((l) => setInList(l.some((x) => x.id === id)));
    store.getProgress().then((l) => setResume(l.filter((x) => x.id === id).sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null));
    store.getQuality().then(setQuality).catch(() => {});
    const loadDl = () => getCompletedDownloadKeys().then(setDownloadedKeys).catch(() => {});
    loadDl();
    return onDownloadsChanged(loadDl);
  }, [id]);

  if (detail.isLoading) return <DetailsSkeleton />;
  if (detail.isError || !detail.data) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="Could not load this title." onRetry={() => detail.refetch()} /></View>;
  const d = detail.data;
  const seasons = (d.seasons ?? []).filter((s) => s.maxEpisode > 0);
  const activeSeason = season ?? seasons.find((s) => s.season > 0)?.season ?? seasons[0]?.season ?? 0;
  const maxEpisode = seasons.find((s) => s.season === activeSeason)?.maxEpisode ?? 0;
  const firstSeason = seasons.find((s) => s.season > 0)?.season ?? seasons[0]?.season ?? 1;
  const duration = formatDuration(d.duration);
  const genreLine = (d.genres?.length ? d.genres : [d.genre]).filter(Boolean)
    .flatMap((g) => String(g).replace(/[\[\]"]/g, '').split(',').map((s) => s.trim()).filter(Boolean));
  const ratingNum = parseFloat(d.rating);
  const ratingLabel = Number.isFinite(ratingNum) && ratingNum > 0 ? `${ratingNum.toFixed(1)}/10` : '';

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
      ? { label: `Watch S${firstSeason} E1`, run: () => play(firstSeason, 1), dlSeason: firstSeason, dlEpisode: 1 }
      : { label: 'Watch Now', run: () => play(0, 0), dlSeason: 0, dlEpisode: 0 };

  const shadow = {
    textShadowColor: 'rgba(0,0,0,0.85)', textShadowRadius: 7,
    textShadowOffset: { width: 0, height: 1 },
  } as const;
  const pill = [styles.actionPill, { backgroundColor: colors.glass, borderColor: colors.glassBorder }];

  // Interleave many categories round-robin so For You is a real mix,
  // deduped, current title excluded, Short Drama excluded (footer only).
  const forYou = (() => {
    const seen = new Set<string>([d.id]);
    const pools = [
      ...(forYouTrending.data?.length ? [forYouTrending.data] : []),
      ...((forYouHome.data?.sections ?? [])
        .filter((sec) => sec.items?.length && !/short\s*drama/i.test(sec.title ?? ''))
        .map((sec) => sec.items)),
    ];
    const mixed: typeof pools[number] = [];
    for (let round = 0; mixed.length < 36; round++) {
      let added = false;
      for (const pool of pools) {
        const item = pool[round];
        if (item && !seen.has(item.id)) { seen.add(item.id); mixed.push(item); added = true; }
        if (mixed.length >= 36) break;
      }
      if (!added) break;
    }
    return {
      mixed: mixed.slice(0, 18),
      movies: mixed.filter((i) => !i.isSeries).slice(0, 14),
      series: mixed.filter((i) => i.isSeries).slice(0, 14),
    };
  })();
  const openForYou = (t: { id: string; title: string }) => navigation.push('Details', { id: t.id, title: t.title });

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} showsVerticalScrollIndicator={false}>
      {/* Backdrop hero */}
      <View>
        <CachedImage uri={d.backdrop || d.cover} widthPx={900} priority="high" recyclingKey={d.id}
          style={{ width: '100%', height: 330 }} />
        {/* Brand bar over artwork: his icon + MAXMOVIES, search/bell/avatar */}
        <View style={styles.brandBar}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 }}>
            <Image source={require('../../assets/icon.png')} style={{ width: 28, height: 28, borderRadius: 7 }} />
            <Text style={[{ color: colors.accent, fontSize: 16, fontWeight: '900', letterSpacing: 0.3 }, shadow]}>
              MAX<Text style={{ color: '#fff' }}>MOVIES</Text>
            </Text>
          </View>
          <PressableScale onPress={() => navigation.navigate('Search')} accessibilityLabel="Search" hitSlop={8}>
            <Ionicons name="search" size={20} color="#fff" />
          </PressableScale>
          <NotificationBellButton navigation={navigation} size={32} />
          <ProfileAvatarButton navigation={navigation} size={32} />
        </View>
        <PressableScale onPress={() => navigation.goBack()} accessibilityLabel="Back"
          style={[styles.topBtn, { left: tokens.screenPad, backgroundColor: colors.badgeBg, borderColor: colors.glassBorder }]}>
          <Ionicons name="arrow-back" size={18} color="#fff" />
        </PressableScale>
        <PressableScale onPress={() => shareTitle(d)} accessibilityLabel="Share" hitSlop={8}
          style={[styles.topBtn, { right: tokens.screenPad, backgroundColor: colors.badgeBg, borderColor: colors.glassBorder }]}>
          <Ionicons name="share-social-outline" size={17} color="#fff" />
        </PressableScale>
        {/* Title + meta, bottom-left like the mockup */}
        <View style={{ position: 'absolute', bottom: 10, left: tokens.screenPad, right: tokens.screenPad }}>
          <Text style={[{ color: '#fff', fontSize: 24, fontWeight: '900', lineHeight: 28 }, shadow]} numberOfLines={3}>{d.title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {ratingLabel ? <>
              <Ionicons name="star" size={14} color={colors.gold} />
              <Text style={[{ color: '#fff', fontSize: 12.5, fontWeight: '800' }, shadow]}>{ratingLabel}</Text>
            </> : null}
            {d.year ? <>
              <Text style={[{ color: 'rgba(255,255,255,0.65)', fontSize: 14 }, shadow]}>|</Text>
              <Ionicons name="calendar-outline" size={13} color="#fff" />
              <Text style={[{ color: '#fff', fontSize: 12.5, fontWeight: '700' }, shadow]}>{d.year}</Text>
            </> : null}
            {genreLine[0] ? <>
              <Text style={[{ color: 'rgba(255,255,255,0.65)', fontSize: 14 }, shadow]}>|</Text>
              <Ionicons name="shield-checkmark-outline" size={13} color="#fff" />
              <Text style={[{ color: '#fff', fontSize: 12.5, fontWeight: '700' }, shadow]}>{genreLine[0]}</Text>
            </> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 7 }}>
            <View style={{ backgroundColor: colors.accent, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
              <Text style={{ color: '#fff', fontSize: 10, fontWeight: '900' }}>HD</Text>
            </View>
            {duration ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Ionicons name="time-outline" size={13} color="#fff" />
              <Text style={[{ color: '#fff', fontSize: 12, fontWeight: '700' }, shadow]}>{duration}</Text>
            </View> : null}
            {(d.contentRating || d.country) ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Ionicons name="shield-outline" size={12} color="#fff" />
              <Text style={[{ color: '#fff', fontSize: 12, fontWeight: '700' }, shadow]}>{d.contentRating || d.country}</Text>
            </View> : null}
            <Text style={[{ color: '#fff', fontSize: 12, fontWeight: '700' }, shadow]}>{d.isSeries ? 'Series' : 'Movie'}</Text>
          </View>
        </View>
      </View>

      <View style={{ paddingHorizontal: tokens.screenPad, paddingTop: 10 }}>
        {/* Watch Now + Trailer */}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <PressableScale onPress={primary.run}
            style={[styles.watchBtn, { backgroundColor: colors.accent, shadowColor: colors.accent }]}>
            <Ionicons name="play" size={17} color={colors.onAccent} />
            <Text style={styles.watchText} numberOfLines={1}>{primary.label}</Text>
          </PressableScale>
          {d.trailerUrl ? (
            <PressableScale onPress={() => navigation.navigate('Player', { title: `${d.title} — Trailer`, directUrl: d.trailerUrl })}
              style={[styles.trailerBtn, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
              <Ionicons name="play-circle-outline" size={17} color={colors.text} />
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 13 }}>Trailer</Text>
            </PressableScale>
          ) : null}
        </View>
        {resume && !d.isSeries ? (
          <PressableScale onPress={() => play(0, 0)} style={{ alignSelf: 'flex-start', marginTop: 8 }}>
            <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 12 }}>Watch from the beginning</Text>
          </PressableScale>
        ) : null}

        {/* Download / My List / Share pills */}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 9 }}>
          <PressableScale onPress={() => download(primary.dlSeason, primary.dlEpisode)} style={pill}
            accessibilityLabel={downloadedKeys.has(completedDownloadKey(d.id, primary.dlSeason, primary.dlEpisode)) ? 'Downloaded' : 'Download'}>
            <Ionicons name={downloadedKeys.has(completedDownloadKey(d.id, primary.dlSeason, primary.dlEpisode)) ? 'checkmark-circle' : 'download-outline'}
              size={16} color={downloadedKeys.has(completedDownloadKey(d.id, primary.dlSeason, primary.dlEpisode)) ? '#22C55E' : colors.text} />
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12.5 }} numberOfLines={1}>
              {downloading ? 'Starting…' : downloadedKeys.has(completedDownloadKey(d.id, primary.dlSeason, primary.dlEpisode)) ? 'Downloaded' : 'Download'}
            </Text>
          </PressableScale>
          <PressableScale onPress={async () => setInList(await store.toggleMyList(d))} style={pill}>
            <Ionicons name={inList ? 'checkmark' : 'add'} size={17} color={inList ? colors.accent : colors.text} />
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12.5 }} numberOfLines={1}>My List</Text>
          </PressableScale>
          <PressableScale onPress={() => shareTitle(d)} style={pill}>
            <Ionicons name="share-social-outline" size={15} color={colors.text} />
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12.5 }} numberOfLines={1}>Share</Text>
          </PressableScale>
        </View>

        {/* Synopsis with blue rule + More */}
        {d.description ? <View style={{ marginTop: 14, borderLeftWidth: 3, borderLeftColor: colors.accent, paddingLeft: 10 }}>
          <Text numberOfLines={descExpanded ? undefined : 4}
            style={{ color: colors.text, lineHeight: 19, fontSize: 13 }}>{d.description}</Text>
          {d.description.length > 220 ? (
            <PressableScale onPress={() => setDescExpanded(!descExpanded)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: 5 }}>
              <Text style={{ color: colors.muted, fontWeight: '700', fontSize: 12 }}>{descExpanded ? 'Less' : 'More'}</Text>
              <Ionicons name={descExpanded ? 'chevron-up' : 'chevron-down'} size={15} color={colors.muted} />
            </PressableScale>
          ) : null}
        </View> : null}

        {/* Genre | Quality | settings row (Hollywood removed here v1.2.0;
            it stays in Home > More / Categories). */}
        <View style={[styles.metaRow, { borderTopColor: colors.border, borderBottomColor: colors.border }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 }}>
            <Ionicons name="film-outline" size={16} color={colors.accent} />
            <Text style={{ color: colors.text, fontSize: 12.5, fontWeight: '800' }} numberOfLines={1}>
              {genreLine.slice(0, 2).join(' \u2022 ') || (d.isSeries ? 'Series' : 'Movie')}
            </Text>
          </View>
          <View style={{ width: 1, height: 18, backgroundColor: colors.border }} />
          <PressableScale onPress={() => setQualityOpen(!qualityOpen)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10 }}>
            <Ionicons name="star" size={13} color={colors.gold} />
            <Text style={{ color: colors.text, fontSize: 12, fontWeight: '700' }}>
              Quality: {QUALITY_OPTIONS.find((o) => o.value === quality)?.label ?? 'Auto'}
            </Text>
            <Ionicons name={qualityOpen ? 'chevron-up' : 'chevron-down'} size={15} color={colors.muted} />
          </PressableScale>
          <View style={{ width: 1, height: 18, backgroundColor: colors.border }} />
          <PressableScale onPress={() => navigation.navigate('Settings')} accessibilityLabel="Settings"
            style={{ paddingLeft: 10 }}>
            <Ionicons name="settings-outline" size={17} color={colors.muted} />
          </PressableScale>
        </View>
        {qualityOpen ? (
          <View style={{ marginTop: 12 }}>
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

        {/* Seasons & episodes (retained for series) */}
        {d.isSeries ? <>
          <View style={styles.sectionHead}>
            <Text style={[styles.heading, { color: colors.text }]}>Episodes</Text>
            <PressableScale onPress={() => setSeasonOpen(!seasonOpen)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12 }}>{activeSeason === 0 ? 'Specials' : `Season ${activeSeason}`}</Text>
              <Ionicons name={seasonOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
            </PressableScale>
          </View>
          {seasonOpen ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 10 }}>
              {seasons.map((s) => (
                <Chip key={s.season} label={s.season === 0 ? 'Specials' : `Season ${s.season}`}
                  active={s.season === activeSeason} onPress={() => { setSeason(s.season); setSeasonOpen(false); }} />
              ))}
            </View>
          ) : null}
          <View style={{ marginTop: 9 }}>
            {maxEpisode ? Array.from({ length: maxEpisode }, (_, i) => i + 1).map((ep) => {
              const isResumeEp = resume?.season === activeSeason && resume?.episode === ep;
              return (
                <View key={ep} style={[styles.episode, {
                  backgroundColor: colors.glass,
                  borderColor: isResumeEp ? colors.accent : colors.glassBorder,
                }]}>
                  <Text style={{ color: colors.accent, fontWeight: '900', fontSize: 12.5, width: 32 }}>E{ep}</Text>
                  <Pressable style={{ flex: 1 }} onPress={() => play(activeSeason, ep)}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>Episode {ep}</Text>
                    <Text style={{ color: colors.muted, fontSize: 11, marginTop: 1 }}>
                      {isResumeEp ? `Continue • ${Math.floor((resume?.positionSec ?? 0) / 60)}m in` : `Season ${activeSeason}`}
                    </Text>
                  </Pressable>
                  <PressableScale onPress={() => play(activeSeason, ep)} accessibilityLabel={`Play episode ${ep}`}>
                    <Ionicons name="play-circle" size={30} color={colors.accent} />
                  </PressableScale>
                  <PressableScale onPress={() => download(activeSeason, ep)}
                    accessibilityLabel={downloadedKeys.has(completedDownloadKey(d.id, activeSeason, ep)) ? `Episode ${ep} downloaded` : `Download episode ${ep}`}
                    style={{ marginLeft: 12 }}>
                    <Ionicons name={downloadedKeys.has(completedDownloadKey(d.id, activeSeason, ep)) ? 'checkmark-circle' : 'download-outline'}
                      size={20} color={downloadedKeys.has(completedDownloadKey(d.id, activeSeason, ep)) ? '#22C55E' : colors.muted} />
                  </PressableScale>
                </View>
              );
            }) : <Text style={{ color: colors.muted }}>No episodes listed for this season.</Text>}
          </View>
        </> : null}

        {/* Cast & Crew circles */}
        {d.cast?.length ? <>
          <View style={styles.sectionHead}>
            <Text style={[styles.heading, { color: colors.text }]}>Cast & Crew</Text>
            {d.cast.length > 8 ? (
              <PressableScale onPress={() => setCastExpanded(!castExpanded)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 12 }}>{castExpanded ? 'Show Less' : 'See All'}</Text>
                <Ionicons name={castExpanded ? 'chevron-up' : 'arrow-forward'} size={15} color={colors.accent} />
              </PressableScale>
            ) : null}
          </View>
          <FlatList horizontal data={castExpanded ? d.cast.slice(0, 30) : d.cast.slice(0, 12)}
            keyExtractor={(c, i) => `${c.staffId}-${i}`}
            showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingTop: 2 }}
            renderItem={({ item }) => (
              <PressableScale style={{ width: 70, alignItems: 'center' }}
                onPress={() => navigation.navigate('CastProfile', { member: item, fromTitleId: d.id, fromTitle: d.title })}>
                {item.avatar
                  ? <CachedImage uri={item.avatar} widthPx={200} recyclingKey={item.staffId}
                      style={{ width: 62, height: 62, borderRadius: 31, borderWidth: 1.5, borderColor: colors.accent }} />
                  : <View style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: avatarColor(item.name || '?'),
                      alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.accent }}>
                      <Text style={{ color: '#fff', fontSize: 22, fontWeight: '900' }}>{(item.name || '?').trim().charAt(0).toUpperCase()}</Text>
                    </View>}
                <Text numberOfLines={2} style={{ color: colors.text, fontSize: 11.5, fontWeight: '700', textAlign: 'center', marginTop: 7, lineHeight: 14 }}>{item.name}</Text>
                {item.character ? <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10.5, marginTop: 1 }}>{item.character}</Text> : null}
              </PressableScale>)} />
        </> : null}
      </View>

      {/* For You: mixed movies + series from many categories, Home rails */}
      {forYou.mixed.length ? <>
        <Rail title="For You" items={forYou.mixed} onPressItem={openForYou} />
        {forYou.movies.length > 3 ? <Rail title="For You Movies" items={forYou.movies} onPressItem={openForYou} /> : null}
        {forYou.series.length > 3 ? <Rail title="For You Series" items={forYou.series} onPressItem={openForYou} /> : null}
      </> : null}

      {/* Must-watch Black Shows: real API titles only, current excluded */}
      {(blackShows.data ?? []).filter((t) => t.id !== d.id).length ? (
        <Rail title="Must-watch Black Shows"
          items={(blackShows.data ?? []).filter((t) => t.id !== d.id)}
          onPressItem={openForYou} />
      ) : null}

      {/* More Like This */}
      {d.related?.length ? <>
        <View style={[styles.sectionHead, { paddingHorizontal: tokens.screenPad }]}>
          <Text style={[styles.heading, { color: colors.text }]}>More Like This</Text>
          {d.related.length > 6 ? (
            <PressableScale onPress={() => setRelatedExpanded(!relatedExpanded)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
              <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 12 }}>{relatedExpanded ? 'Show Less' : 'See All'}</Text>
              <Ionicons name={relatedExpanded ? 'chevron-up' : 'arrow-forward'} size={15} color={colors.accent} />
            </PressableScale>
          ) : null}
        </View>
        {relatedExpanded ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: tokens.railGap, paddingHorizontal: tokens.screenPad, paddingBottom: 26 }}>
            {d.related.map((item) => (
              <PosterCard key={item.id} item={item} width={88}
                onPress={() => navigation.push('Details', { id: item.id, title: item.title })} />
            ))}
          </View>
        ) : (
          <FlatList horizontal data={d.related} keyExtractor={(i) => i.id} showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: tokens.railGap, paddingBottom: 26 }}
            renderItem={({ item }) => <PosterCard item={item} width={88}
              onPress={() => navigation.push('Details', { id: item.id, title: item.title })} />} />
        )}
      </> : <View style={{ height: 26 }} />}
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  brandBar: {
    position: 'absolute', top: 40, left: tokens.screenPad, right: tokens.screenPad,
    flexDirection: 'row', alignItems: 'center', gap: 8,
  },
  topBtn: { position: 'absolute', top: 80, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  watchBtn: {
    flex: 1.35, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    height: 42, borderRadius: 999, paddingHorizontal: 12,
    shadowOpacity: 0.55, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 8,
  },
  watchText: { color: '#fff', fontWeight: '900', fontSize: 13.5 },
  trailerBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    height: 42, borderRadius: 999, borderWidth: 1, paddingHorizontal: 10,
  },
  actionPill: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    height: 40, borderRadius: 999, borderWidth: 1, paddingHorizontal: 8,
  },
  metaRow: {
    flexDirection: 'row', alignItems: 'center', marginTop: 13, paddingVertical: 10,
    borderTopWidth: 1, borderBottomWidth: 1,
  },
  sectionHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 18, marginBottom: 8,
  },
  heading: { fontSize: 15.5, fontWeight: '900' },
  episode: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 9, borderRadius: tokens.radiusCard, borderWidth: 1, marginBottom: 7 },
});
