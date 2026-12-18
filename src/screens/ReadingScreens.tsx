import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, Image, TextInput, FlatList, StyleSheet,
  Share, RefreshControl, useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { novelsService } from '../api/novelsService';
import { newsService } from '../api/newsService';
import { useTheme } from '../context/ThemeContext';
import {
  Loading, ErrorState, EmptyState, Chip, PressableScale, RatingBadge,
  ScreenHeader, BrandHeader, Skeleton,
} from '../components/ui';
import { tokens } from '../theme';
import { CachedImage } from '../components/CachedImage';
import { store } from '../storage/store';
import type { NewsItem, Novel, NovelBookmark, ReadingProgress, ReaderTheme } from '../types';

// Book-like design: system serif, framed covers, gold ornament accents,
// on top of the Day 1 design system (glass cards, blue accent, tokens).
const SERIF = 'serif';
const GOLD = '#C9A227';
const NOVEL_GENRES = ['Love', 'Romance', 'Fantasy', 'Action', 'Mystery', 'Billionaire', 'Werewolf', 'Revenge'];

function Ornament({ color = GOLD }: { color?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 8 }}>
      <View style={{ flex: 1, height: 1, backgroundColor: color, opacity: 0.55 }} />
      <Text style={{ color, fontSize: 13 }}>✦</Text>
      <View style={{ flex: 1, height: 1, backgroundColor: color, opacity: 0.55 }} />
    </View>
  );
}

function progressPct(chapter: number, total?: number) {
  if (!total || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((chapter / total) * 100)));
}

function novelFromProgress(p: ReadingProgress): Novel {
  return p.novel ?? {
    id: p.novelId, title: p.title, cover: p.cover, author: p.author ?? '',
    description: '', score: '', totalChapters: p.totalChapters ?? 0,
    genres: [], detailPath: '',
  };
}

function shareNovel(novel: Novel, chapterNumber?: number) {
  const where = chapterNumber ? ` — Chapter ${chapterNumber}` : '';
  Share.share({
    title: novel.title,
    message: `📖 ${novel.title}${where}${novel.author ? ` by ${novel.author}` : ''}\nRead it on MaxMovies`,
  }).catch(() => {});
}

function shareNews(item: NewsItem) {
  // Summary only — the external publisher link is deliberately never shared
  // or opened (Max, 2026-12-16: no read-more referral).
  Share.share({
    title: item.title,
    message: `📰 ${item.title}\n\n${item.summary}\n\nVia MaxMovies News`,
  }).catch(() => {});
}

/* ------------------------------------------------------------------ Novels */

type NovelShelf = 'discover' | 'continue' | 'bookmarks';

export function NovelsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [text, setText] = useState('love');
  const [keyword, setKeyword] = useState('love');
  const [shelf, setShelf] = useState<NovelShelf>('discover');
  const [reading, setReading] = useState<ReadingProgress[]>([]);
  const [bookmarks, setBookmarks] = useState<NovelBookmark[]>([]);

  useEffect(() => {
    const t = setTimeout(() => setKeyword(text.trim() || 'love'), 500);
    return () => clearTimeout(t);
  }, [text]);

  const loadLocal = useCallback(() => {
    store.getReading().then(setReading).catch(() => {});
    store.getNovelBookmarks().then(setBookmarks).catch(() => {});
  }, []);
  useFocusEffect(useCallback(() => { loadLocal(); }, [loadLocal]));

  const q = useQuery({ queryKey: ['novels', keyword], queryFn: () => novelsService.search(keyword) });
  const bookmarkIds = useMemo(() => new Set(bookmarks.map((b) => b.novel.id)), [bookmarks]);
  const progressById = useMemo(
    () => new Map(reading.map((p) => [p.novelId, p])), [reading]);

  const columns = width >= 720 ? 4 : width >= 430 ? 3 : 2;
  const colW = (width - tokens.screenPad * 2 - 14 * (columns - 1)) / columns;

  const toggleBookmark = async (novel: Novel) => {
    await store.toggleNovelBookmark(novel);
    loadLocal();
  };

  const shelfData: Novel[] =
    shelf === 'bookmarks' ? bookmarks.map((b) => b.novel)
    : shelf === 'continue' ? reading.map(novelFromProgress)
    : (q.data ?? []);

  const renderBook = ({ item: n }: { item: Novel }) => {
    const progress = progressById.get(n.id);
    const pct = progress ? progressPct(progress.chapterNumber, n.totalChapters || progress.totalChapters) : 0;
    const saved = bookmarkIds.has(n.id);
    return (
      <PressableScale
        accessibilityLabel={n.title}
        onPress={() => navigation.navigate('NovelChapters', { novel: n })}
        style={[styles.bookCard, { width: colW, backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
        <View style={[styles.coverFrame, { borderColor: GOLD }]}>
          {n.cover
            ? <CachedImage uri={n.cover} widthPx={300} style={{ width: '100%', height: colW * 1.32 }} />
            : <View style={{ width: '100%', height: colW * 1.32, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="book-outline" size={36} color={GOLD} /></View>}
          <RatingBadge rating={n.score} style={{ position: 'absolute', top: 7, left: 7 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={saved ? `Remove ${n.title} bookmark` : `Bookmark ${n.title}`}
            hitSlop={8}
            onPress={() => toggleBookmark(n)}
            style={[styles.bookmarkBtn, { backgroundColor: colors.badgeBg }]}>
            <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} size={17} color={saved ? GOLD : '#fff'} />
          </Pressable>
          {progress ? (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.max(pct, 3)}%`, backgroundColor: colors.accent }]} />
            </View>
          ) : null}
        </View>
        <Text numberOfLines={2} style={{ color: colors.text, fontFamily: SERIF, fontWeight: '700', fontSize: 15, marginTop: 10, lineHeight: 19 }}>{n.title}</Text>
        <Text numberOfLines={1} style={{ color: colors.muted, fontFamily: SERIF, fontStyle: 'italic', fontSize: 12, marginTop: 3 }}>
          by {n.author || 'Unknown author'}
        </Text>
        <Text style={{ color: GOLD, fontSize: 11, fontWeight: '700', marginTop: 6 }}>
          {progress
            ? `Chapter ${progress.chapterNumber}${pct ? `  •  ${pct}% read` : ''}`
            : [n.totalChapters ? `${n.totalChapters} chapters` : '',
               n.score && n.score !== '0' ? `★ ${n.score}` : ''].filter(Boolean).join('   •   ')}
        </Text>
        {n.genres?.length ? (
          <Text numberOfLines={1} style={{ color: colors.accent, fontSize: 11, marginTop: 3 }}>{n.genres.join(' • ')}</Text>
        ) : null}
      </PressableScale>
    );
  };

  const header = (
    <View>
      <BrandHeader navigation={navigation} />
      <View style={{ paddingHorizontal: tokens.screenPad, paddingTop: 14 }}>
        <Text style={{ color: GOLD, fontFamily: SERIF, letterSpacing: 3, fontSize: 11, fontWeight: '700' }}>THE LIBRARY</Text>
        <Text style={{ color: colors.text, fontFamily: SERIF, fontSize: 34, fontWeight: '700', marginTop: 2 }}>Novels</Text>
        <Ornament />
        <View style={[styles.searchBox, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
          <Ionicons name="search" size={18} color={colors.muted} />
          <TextInput
            value={text} onChangeText={setText}
            onSubmitEditing={() => { setShelf('discover'); setKeyword(text.trim() || 'love'); }}
            placeholder="Search title or author…" placeholderTextColor={colors.muted}
            returnKeyType="search"
            style={{ flex: 1, color: colors.text, fontFamily: SERIF, fontSize: 15, paddingVertical: 4 }} />
          {text ? (
            <Pressable hitSlop={8} accessibilityLabel="Clear search" onPress={() => setText('love')}>
              <Ionicons name="close-circle" size={19} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: 8, paddingTop: 14 }}>
        <Chip label="Discover" icon="compass-outline" active={shelf === 'discover'} onPress={() => setShelf('discover')} />
        <Chip label={`Continue${reading.length ? ` (${reading.length})` : ''}`} icon="book-outline"
          active={shelf === 'continue'} onPress={() => setShelf('continue')} />
        <Chip label={`Bookmarks${bookmarks.length ? ` (${bookmarks.length})` : ''}`} icon="bookmark-outline"
          active={shelf === 'bookmarks'} onPress={() => setShelf('bookmarks')} />
      </ScrollView>

      {shelf === 'discover' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: 8, paddingTop: 10 }}>
          {NOVEL_GENRES.map((g) => (
            <Chip key={g} label={g} active={keyword.toLowerCase() === g.toLowerCase()}
              onPress={() => { setText(g); setKeyword(g); }} />
          ))}
        </ScrollView>
      ) : null}

      {shelf === 'discover' && reading.length ? (
        <View style={{ marginTop: 18 }}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Continue Reading</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: tokens.railGap, paddingTop: 10 }}>
            {reading.slice(0, 10).map((p) => {
              const novel = novelFromProgress(p);
              const pct = progressPct(p.chapterNumber, novel.totalChapters || p.totalChapters);
              return (
                <PressableScale key={p.novelId} style={{ width: 132 }}
                  accessibilityLabel={`Continue ${p.title} chapter ${p.chapterNumber}`}
                  onPress={() => navigation.navigate('Reader', { novel, chapterNumber: p.chapterNumber })}>
                  <View style={{ width: 132, height: 176, borderRadius: tokens.radiusPoster, overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
                    {p.cover ? <CachedImage uri={p.cover} widthPx={300} style={{ width: '100%', height: '100%' }} /> : null}
                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, { width: `${Math.max(pct, 3)}%`, backgroundColor: colors.accent }]} />
                    </View>
                  </View>
                  <Text numberOfLines={2} style={{ color: colors.text, fontFamily: SERIF, fontWeight: '700', fontSize: 13, marginTop: 7, lineHeight: 16 }}>{p.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>
                    Chapter {p.chapterNumber}{pct ? `  •  ${pct}%` : ''}
                  </Text>
                </PressableScale>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <Text style={[styles.sectionTitle, { color: colors.text, marginTop: 20 }]}>
        {shelf === 'bookmarks' ? 'Your Bookmarks' : shelf === 'continue' ? 'Continue Reading' : 'On the Shelves'}
      </Text>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {shelf === 'discover' && q.isLoading ? (
        <>
          {header}
          <View style={{ flexDirection: 'row', gap: 14, paddingHorizontal: tokens.screenPad, paddingTop: 14 }}>
            {[0, 1].map((i) => (
              <View key={i} style={{ width: colW }}>
                <Skeleton width={colW} height={colW * 1.32} radius={12} />
                <Skeleton width={colW * 0.8} height={12} radius={5} style={{ marginTop: 10 }} />
                <Skeleton width={colW * 0.55} height={10} radius={5} style={{ marginTop: 6 }} />
              </View>
            ))}
          </View>
        </>
      ) : shelf === 'discover' && q.isError ? (
        <>{header}<ErrorState message="Novel search failed." onRetry={() => q.refetch()} /></>
      ) : (
        <FlatList
          key={`novels-${columns}`}
          data={shelfData}
          keyExtractor={(n) => n.id}
          numColumns={columns}
          columnWrapperStyle={{ gap: 14, paddingHorizontal: tokens.screenPad }}
          contentContainerStyle={{ paddingBottom: 28 }}
          ListHeaderComponent={header}
          refreshControl={
            <RefreshControl refreshing={q.isRefetching} onRefresh={() => { loadLocal(); q.refetch(); }}
              tintColor={colors.accent} colors={[colors.accent]} />
          }
          ListEmptyComponent={
            <EmptyState
              icon={shelf === 'bookmarks' ? 'bookmark-outline' : 'book-outline'}
              message={shelf === 'bookmarks'
                ? 'No bookmarks yet. Tap the bookmark on any novel to save it here.'
                : shelf === 'continue'
                  ? 'Nothing in progress yet. Open a novel and your place will be kept here.'
                  : 'No novels found on these shelves.'}
              actionLabel={shelf !== 'discover' ? 'Discover novels' : undefined}
              onAction={shelf !== 'discover' ? () => setShelf('discover') : undefined} />
          }
          renderItem={renderBook} />
      )}
    </View>
  );
}

export function NovelChaptersScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const novel: Novel = route.params.novel;
  const q = useQuery({ queryKey: ['novelChapters', novel.id], queryFn: () => novelsService.chapters(novel.id) });
  const [resumeChapter, setResumeChapter] = useState<number | null>(null);
  const [bookmarked, setBookmarked] = useState(false);
  const [descOpen, setDescOpen] = useState(false);
  const [chapterSearch, setChapterSearch] = useState('');
  const [newestFirst, setNewestFirst] = useState(false);

  const loadLocal = useCallback(() => {
    store.getReading().then((l) => setResumeChapter(l.find((x) => x.novelId === novel.id)?.chapterNumber ?? null)).catch(() => {});
    store.getNovelBookmarks().then((l) => setBookmarked(l.some((x) => x.novel.id === novel.id))).catch(() => {});
  }, [novel.id]);
  useFocusEffect(useCallback(() => { loadLocal(); }, [loadLocal]));

  const chapters = useMemo(() => {
    const all = [...(q.data ?? [])].sort((a, b) => a.number - b.number);
    const term = chapterSearch.trim().toLowerCase();
    const filtered = term
      ? all.filter((c) => String(c.number) === term || (c.title || '').toLowerCase().includes(term))
      : all;
    return newestFirst ? [...filtered].reverse() : filtered;
  }, [q.data, chapterSearch, newestFirst]);

  const total = q.data?.length || novel.totalChapters || 0;
  const pct = resumeChapter ? progressPct(resumeChapter, total) : 0;
  const firstChapter = q.data?.length ? Math.min(...q.data.map((c) => c.number)) : 1;

  const header = (
    <View>
      <View style={{ alignItems: 'center', paddingHorizontal: 24, paddingTop: 8 }}>
        <View style={[styles.heroFrame, { borderColor: GOLD, backgroundColor: colors.card }]}>
          {novel.cover
            ? <CachedImage uri={novel.cover} widthPx={360} style={{ width: 150, height: 210, borderRadius: 6 }} />
            : <View style={{ width: 150, height: 210, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="book-outline" size={54} color={GOLD} /></View>}
        </View>
        <Text style={{ color: colors.text, fontFamily: SERIF, fontSize: 25, fontWeight: '700', textAlign: 'center', marginTop: 16, lineHeight: 31 }}>
          {novel.title}
        </Text>
        <Text style={{ color: colors.muted, fontFamily: SERIF, fontStyle: 'italic', marginTop: 5 }}>
          by {novel.author || 'Unknown author'}
        </Text>
        <View style={{ width: 180 }}><Ornament /></View>
        <Text style={{ color: GOLD, fontSize: 12, fontWeight: '700' }}>
          {[total ? `${total} chapters` : '',
            novel.score && novel.score !== '0' ? `★ ${novel.score}` : ''].filter(Boolean).join('   •   ')}
        </Text>
        {novel.genres?.length ? (
          <Text style={{ color: colors.accent, marginTop: 5, fontSize: 12, fontWeight: '600' }}>{novel.genres.join('  •  ')}</Text>
        ) : null}

        {resumeChapter ? (
          <View style={{ width: '100%', marginTop: 16 }}>
            <View style={[styles.progressTrack, { position: 'relative', height: 6, borderRadius: 3, backgroundColor: colors.glassBorder }]}>
              <View style={[styles.progressFill, { width: `${Math.max(pct, 3)}%`, backgroundColor: colors.accent, borderRadius: 3 }]} />
            </View>
            <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 6 }}>
              Chapter {resumeChapter}{total ? ` of ${total}` : ''}{pct ? `  •  ${pct}% read` : ''}
            </Text>
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', gap: 10, marginTop: 16, flexWrap: 'wrap', justifyContent: 'center' }}>
          <PressableScale
            onPress={() => navigation.navigate('Reader', { novel, chapterNumber: resumeChapter ?? firstChapter })}
            style={{ backgroundColor: colors.accent, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 26, flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <Ionicons name="book" size={16} color={colors.onAccent} />
            <Text style={{ color: colors.onAccent, fontWeight: '800' }}>
              {resumeChapter ? `Continue Chapter ${resumeChapter}` : 'Start Reading'}
            </Text>
          </PressableScale>
          <PressableScale
            accessibilityLabel={bookmarked ? 'Remove bookmark' : 'Bookmark novel'}
            onPress={async () => { setBookmarked(await store.toggleNovelBookmark(novel)); }}
            style={[styles.roundAction, { backgroundColor: colors.glass, borderColor: bookmarked ? GOLD : colors.glassBorder }]}>
            <Ionicons name={bookmarked ? 'bookmark' : 'bookmark-outline'} size={19} color={bookmarked ? GOLD : colors.text} />
          </PressableScale>
          <PressableScale
            accessibilityLabel="Share novel"
            onPress={() => shareNovel(novel, resumeChapter ?? undefined)}
            style={[styles.roundAction, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
            <Ionicons name="share-social-outline" size={19} color={colors.text} />
          </PressableScale>
        </View>

        {novel.description ? (
          <Pressable onPress={() => setDescOpen((v) => !v)}>
            <Text numberOfLines={descOpen ? undefined : 4}
              style={{ color: colors.muted, fontFamily: SERIF, fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 16 }}>
              {novel.description}
            </Text>
            <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13, textAlign: 'center', marginTop: 6 }}>
              {descOpen ? 'Show less' : 'Show more'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View style={{ paddingHorizontal: tokens.screenPad, marginTop: 20 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ color: colors.text, fontFamily: SERIF, fontSize: 19, fontWeight: '700', flex: 1 }}>Contents</Text>
          <Chip label={newestFirst ? 'Newest first' : 'Oldest first'} icon="swap-vertical"
            onPress={() => setNewestFirst((v) => !v)} />
        </View>
        <Ornament />
        <View style={[styles.searchBox, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
          <Ionicons name="search" size={17} color={colors.muted} />
          <TextInput value={chapterSearch} onChangeText={setChapterSearch}
            placeholder="Find chapter number or title…" placeholderTextColor={colors.muted}
            style={{ flex: 1, color: colors.text, fontFamily: SERIF, fontSize: 14, paddingVertical: 3 }} />
          {chapterSearch ? (
            <Pressable hitSlop={8} accessibilityLabel="Clear chapter search" onPress={() => setChapterSearch('')}>
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
        <View style={{ height: 12 }} />
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <BrandHeader navigation={navigation} />
      <Pressable onPress={() => navigation.goBack()} style={[styles.backBtn, { paddingTop: 10 }]} hitSlop={10} accessibilityLabel="Back">
        <Ionicons name="arrow-back" size={24} color={colors.text} />
      </Pressable>
      {q.isLoading ? <>{header}<Loading label="Loading chapters…" /></>
        : q.isError ? <>{header}<ErrorState message="Could not load chapters." onRetry={() => q.refetch()} /></>
        : (
          <FlatList
            data={chapters}
            keyExtractor={(c) => c.id}
            ListHeaderComponent={header}
            contentContainerStyle={{ paddingBottom: 28 }}
            initialNumToRender={20}
            windowSize={7}
            ListEmptyComponent={
              <EmptyState icon="list-outline"
                message={chapterSearch ? 'No chapter matches that search.' : 'No chapters returned for this novel.'} />
            }
            renderItem={({ item }) => {
              const isResume = resumeChapter === item.number;
              const isRead = !!resumeChapter && item.number < resumeChapter;
              return (
                <PressableScale
                  onPress={() => navigation.navigate('Reader', { novel, chapterNumber: item.number })}
                  style={[styles.chapterRow, {
                    backgroundColor: colors.glass,
                    borderColor: isResume ? GOLD : colors.glassBorder,
                    borderWidth: isResume ? 1.5 : 1,
                  }]}>
                  <View style={[styles.chapterNum, { borderColor: GOLD }]}>
                    <Text style={{ color: GOLD, fontFamily: SERIF, fontWeight: '700', fontSize: 13 }}>{item.number}</Text>
                  </View>
                  <Text numberOfLines={2} style={{ color: isRead ? colors.muted : colors.text, fontFamily: SERIF, fontSize: 15, flex: 1, lineHeight: 20 }}>
                    {item.title || `Chapter ${item.number}`}
                  </Text>
                  {isResume
                    ? <Text style={{ color: GOLD, fontSize: 10, fontWeight: '800' }}>READING</Text>
                    : isRead ? <Ionicons name="checkmark-circle" size={17} color={colors.accent} /> : null}
                  <Ionicons name="chevron-forward" size={17} color={colors.muted} />
                </PressableScale>
              );
            }} />
        )}
    </View>
  );
}

/* ------------------------------------------------------------------ Reader */

const READER_THEMES: Record<ReaderTheme, { label: string; bg: string; fg: string; muted: string; swatch: string }> = {
  paper: { label: 'Paper', bg: '#FFFFFF', fg: '#1D2433', muted: '#687386', swatch: '#FFFFFF' },
  sepia: { label: 'Sepia', bg: '#F4E8CF', fg: '#3B2C1A', muted: '#8A7355', swatch: '#E8D5AE' },
  dark: { label: 'Dark', bg: '#0B0F19', fg: '#EDE6D6', muted: '#9AA7B8', swatch: '#151D2E' },
};

export function ReaderScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const novel: Novel = route.params.novel;
  const chapterNumber: number = route.params.chapterNumber;
  const [theme, setTheme] = useState<ReaderTheme>('dark');
  const [font, setFont] = useState(17);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);

  useEffect(() => {
    store.getReaderPrefs().then((p) => { setTheme(p.theme); setFont(p.fontSize); }).catch(() => {});
    store.getNovelBookmarks().then((l) => setBookmarked(l.some((x) => x.novel.id === novel.id))).catch(() => {});
  }, [novel.id]);

  const chapters = useQuery({ queryKey: ['novelChapters', novel.id], queryFn: () => novelsService.chapters(novel.id) });
  const sorted = useMemo(
    () => [...(chapters.data ?? [])].sort((a, b) => a.number - b.number), [chapters.data]);
  const index = sorted.findIndex((c) => c.number === chapterNumber);
  const chapter = index >= 0 ? sorted[index] : undefined;
  const prev = index > 0 ? sorted[index - 1] : undefined;
  const next = index >= 0 && index < sorted.length - 1 ? sorted[index + 1] : undefined;
  const total = sorted.length || novel.totalChapters || 0;
  const pct = progressPct(chapterNumber, total);

  const content = useQuery({
    queryKey: ['novelChapter', chapter?.fileUrl], enabled: !!chapter,
    queryFn: () => novelsService.chapter(chapter!.fileUrl),
  });

  useEffect(() => {
    store.saveReading({
      novelId: novel.id, title: novel.title, cover: novel.cover, chapterNumber,
      updatedAt: Date.now(), author: novel.author,
      totalChapters: total || novel.totalChapters, novel,
    });
    // total settles after chapters load; chapterNumber is the real trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterNumber, novel.id]);

  const savePrefs = (nextTheme: ReaderTheme, nextFont: number) => {
    const clamped = Math.min(26, Math.max(13, nextFont));
    setTheme(nextTheme);
    setFont(clamped);
    store.setReaderPrefs({ theme: nextTheme, fontSize: clamped });
  };

  const t = READER_THEMES[theme];
  const paragraphs = (content.data ?? '').split(/\n\s*\n|\n/).map((s) => s.trim()).filter(Boolean);
  const first = paragraphs[0] ?? '';

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 52, paddingBottom: 8 }}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} accessibilityLabel="Back to contents">
          <Ionicons name="arrow-back" size={24} color={t.fg} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: t.fg, fontFamily: SERIF, fontWeight: '700' }}>{novel.title}</Text>
          <Text style={{ color: t.muted, fontSize: 11, marginTop: 1 }}>
            Chapter {chapterNumber}{total ? ` of ${total}` : ''}{pct ? `  •  ${pct}%` : ''}
          </Text>
        </View>
        <Pressable hitSlop={8} accessibilityLabel={bookmarked ? 'Remove bookmark' : 'Bookmark novel'}
          onPress={async () => setBookmarked(await store.toggleNovelBookmark(novel))}>
          <Ionicons name={bookmarked ? 'bookmark' : 'bookmark-outline'} size={21} color={bookmarked ? GOLD : t.fg} />
        </Pressable>
        <Pressable hitSlop={8} accessibilityLabel="Share chapter" onPress={() => shareNovel(novel, chapterNumber)}>
          <Ionicons name="share-social-outline" size={21} color={t.fg} />
        </Pressable>
        <Pressable hitSlop={8} accessibilityLabel="Reader settings" onPress={() => setSettingsOpen((v) => !v)}>
          <Text style={{ color: t.fg, fontFamily: SERIF, fontWeight: '800', fontSize: 17 }}>Aa</Text>
        </Pressable>
      </View>

      <View style={[styles.progressTrack, { position: 'relative', height: 3, backgroundColor: theme === 'dark' ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.10)' }]}>
        <View style={[styles.progressFill, { width: `${Math.max(pct, 2)}%`, backgroundColor: colors.accent }]} />
      </View>

      {settingsOpen ? (
        <View style={{
          marginHorizontal: 16, marginTop: 12, padding: 14, borderRadius: 16, borderWidth: 1,
          backgroundColor: theme === 'dark' ? '#151D2E' : 'rgba(255,255,255,0.72)',
          borderColor: theme === 'dark' ? 'rgba(120,160,230,0.22)' : 'rgba(0,0,0,0.10)',
        }}>
          <Text style={{ color: t.fg, fontWeight: '800', marginBottom: 10 }}>Reader theme</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {(Object.keys(READER_THEMES) as ReaderTheme[]).map((key) => (
              <Pressable key={key} onPress={() => savePrefs(key, font)}
                accessibilityRole="button" accessibilityState={{ selected: theme === key }}
                style={{
                  flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 12, borderWidth: theme === key ? 2 : 1,
                  borderColor: theme === key ? colors.accent : t.muted, backgroundColor: READER_THEMES[key].swatch,
                }}>
                <Text style={{ color: READER_THEMES[key].fg, fontFamily: SERIF, fontWeight: '800' }}>Aa</Text>
                <Text style={{ color: READER_THEMES[key].fg, fontSize: 11, marginTop: 2 }}>{READER_THEMES[key].label}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14 }}>
            <Text style={{ color: t.fg, fontWeight: '800', flex: 1 }}>Text size</Text>
            <Pressable hitSlop={8} accessibilityLabel="Smaller text" onPress={() => savePrefs(theme, font - 1)}
              style={[styles.fontBtn, { borderColor: t.muted }]}>
              <Text style={{ color: t.fg, fontFamily: SERIF, fontWeight: '700' }}>A−</Text>
            </Pressable>
            <Text style={{ color: t.muted, width: 44, textAlign: 'center', fontWeight: '700' }}>{font}</Text>
            <Pressable hitSlop={8} accessibilityLabel="Larger text" onPress={() => savePrefs(theme, font + 1)}
              style={[styles.fontBtn, { borderColor: t.muted }]}>
              <Text style={{ color: t.fg, fontFamily: SERIF, fontWeight: '700', fontSize: 17 }}>A+</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {chapters.isLoading || content.isLoading ? <Loading label="Loading chapter…" />
        : !chapter ? <EmptyState icon="book-outline" message="This chapter was not found." />
        : content.isError ? <ErrorState message="Could not load this chapter." onRetry={() => content.refetch()} />
        : (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 14, paddingBottom: 44 }}>
            <Text style={{ color: GOLD, fontFamily: SERIF, letterSpacing: 3, fontSize: 11, fontWeight: '700', textAlign: 'center' }}>
              CHAPTER {chapterNumber}
            </Text>
            {chapter.title ? (
              <Text style={{ color: t.fg, fontFamily: SERIF, fontSize: 22, fontWeight: '700', textAlign: 'center', lineHeight: 29, marginTop: 8 }}>
                {chapter.title}
              </Text>
            ) : null}
            <View style={{ paddingHorizontal: 40 }}><Ornament /></View>
            {first ? (
              <Text style={{ color: t.fg, fontFamily: SERIF, fontSize: font, lineHeight: font * 1.75, marginTop: 8 }}>
                <Text style={{ color: GOLD, fontSize: font * 2.1, fontWeight: '700' }}>{first.charAt(0)}</Text>
                {first.slice(1)}
              </Text>
            ) : (
              <Text style={{ color: t.muted, fontFamily: SERIF, fontStyle: 'italic', textAlign: 'center', marginTop: 20 }}>
                This chapter returned no text.
              </Text>
            )}
            {paragraphs.slice(1).map((para, i) => (
              <Text key={i} style={{ color: t.fg, fontFamily: SERIF, fontSize: font, lineHeight: font * 1.75, marginTop: font * 0.9, textAlign: 'justify' }}>
                {para}
              </Text>
            ))}
            <View style={{ paddingHorizontal: 40, marginTop: 26 }}><Ornament /></View>
            <Text style={{ color: t.muted, fontFamily: SERIF, fontStyle: 'italic', textAlign: 'center', fontSize: 12 }}>
              End of Chapter {chapterNumber}
            </Text>
          </ScrollView>
        )}

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 16, gap: 12 }}>
        <Pressable disabled={!prev}
          onPress={() => prev && navigation.replace('Reader', { novel, chapterNumber: prev.number })}
          style={{ opacity: prev ? 1 : 0.35, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 22, borderWidth: 1, borderColor: GOLD }}>
          <Text style={{ color: t.fg, fontFamily: SERIF, fontWeight: '700' }}>← Previous</Text>
        </Pressable>
        <Pressable disabled={!next}
          onPress={() => next && navigation.replace('Reader', { novel, chapterNumber: next.number })}
          style={{ opacity: next ? 1 : 0.35, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 22, backgroundColor: colors.accent }}>
          <Text style={{ color: '#fff', fontFamily: SERIF, fontWeight: '700' }}>
            {next ? 'Next Chapter →' : 'Last Chapter'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------- News */

// The feed has no category field, so categories are inferred from the
// headline/summary text and chips only appear for categories present.
const NEWS_CATEGORIES: { label: string; pattern: RegExp }[] = [
  { label: 'Movies', pattern: /\b(movie|film|cinema|box office|trailer|actor|actress|director)\b/i },
  { label: 'TV', pattern: /\b(tv|series|season|episode|netflix|streaming|show)\b/i },
  { label: 'Music', pattern: /\b(music|song|album|singer|rapper|concert|tour)\b/i },
  { label: 'Sports', pattern: /\b(football|soccer|match|league|goal|player|coach|tournament)\b/i },
  { label: 'Celebrity', pattern: /\b(celebrity|star|wedding|baby|birthday|instagram|fashion)\b/i },
];

function newsCategory(item: NewsItem): string {
  const text = `${item.title} ${item.summary}`;
  return NEWS_CATEGORIES.find((c) => c.pattern.test(text))?.label ?? 'Entertainment';
}

export function NewsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const q = useQuery({ queryKey: ['news'], queryFn: newsService.list });

  const items = q.data ?? [];
  const categories = useMemo(() => {
    const present = new Set(items.map(newsCategory));
    return ['All', ...NEWS_CATEGORIES.map((c) => c.label).filter((l) => present.has(l)),
      ...(present.has('Entertainment') ? ['Entertainment'] : [])];
  }, [items]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return items.filter((item) =>
      (category === 'All' || newsCategory(item) === category) &&
      (!term || `${item.title} ${item.summary}`.toLowerCase().includes(term)));
  }, [items, search, category]);

  const header = (
    <View>
      <ScreenHeader title="News" subtitle="Headlines and summaries, inside MaxMovies" navigation={navigation} />
      <View style={{ paddingHorizontal: tokens.screenPad }}>
        <View style={[styles.searchBox, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
          <Ionicons name="search" size={18} color={colors.muted} />
          <TextInput value={search} onChangeText={setSearch}
            placeholder="Search headlines…" placeholderTextColor={colors.muted}
            returnKeyType="search"
            style={{ flex: 1, color: colors.text, fontSize: 15, paddingVertical: 4 }} />
          {search ? (
            <Pressable hitSlop={8} accessibilityLabel="Clear search" onPress={() => setSearch('')}>
              <Ionicons name="close-circle" size={19} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
      </View>
      {categories.length > 2 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: 8, paddingTop: 12, paddingBottom: 4 }}>
          {categories.map((c) => (
            <Chip key={c} label={c} active={category === c} onPress={() => setCategory(c)} />
          ))}
        </ScrollView>
      ) : null}
      <View style={{ height: 10 }} />
    </View>
  );

  if (q.isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <View style={{ paddingHorizontal: tokens.screenPad, gap: 14 }}>
          {[0, 1, 2].map((i) => (
            <View key={i}>
              <Skeleton width="100%" height={i === 0 ? 190 : 110} radius={16} />
              <Skeleton width="82%" height={14} radius={6} style={{ marginTop: 10 }} />
              <Skeleton width="55%" height={11} radius={5} style={{ marginTop: 6 }} />
            </View>
          ))}
        </View>
      </View>
    );
  }
  if (q.isError) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <ErrorState message="News is unavailable right now." onRetry={() => q.refetch()} />
      </View>
    );
  }

  return (
    <FlatList
      data={visible}
      keyExtractor={(n) => n.id}
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingBottom: 28 }}
      ListHeaderComponent={header}
      refreshControl={
        <RefreshControl refreshing={q.isRefetching} onRefresh={() => q.refetch()}
          tintColor={colors.accent} colors={[colors.accent]} />
      }
      ListEmptyComponent={
        <EmptyState icon="newspaper-outline"
          message={search || category !== 'All' ? 'No headlines match that filter.' : 'No news returned right now.'}
          actionLabel={search || category !== 'All' ? 'Show all news' : undefined}
          onAction={search || category !== 'All' ? () => { setSearch(''); setCategory('All'); } : undefined} />
      }
      renderItem={({ item, index }) => {
        const featured = index === 0 && !search && category === 'All';
        return (
          <PressableScale
            accessibilityLabel={item.title}
            onPress={() => navigation.navigate('NewsArticle', { item })}
            style={[styles.newsCard, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
            {item.image ? (
              <Image source={{ uri: item.image }} resizeMode="cover"
                style={{ width: '100%', height: featured ? 205 : 150, backgroundColor: colors.card }} />
            ) : (
              <View style={{ width: '100%', height: featured ? 150 : 96, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="newspaper-outline" size={38} color={colors.muted} />
              </View>
            )}
            <View style={{ padding: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={[styles.categoryPill, { backgroundColor: colors.accentSoft, borderColor: colors.glassBorder }]}>
                  <Text style={{ color: colors.accent, fontSize: 10.5, fontWeight: '800' }}>{newsCategory(item).toUpperCase()}</Text>
                </View>
                <Text style={{ color: colors.muted, fontSize: 11.5, flex: 1 }}>
                  {[item.age, item.reads ? `${item.reads} reads` : ''].filter(Boolean).join('  •  ')}
                </Text>
                <Pressable hitSlop={8} accessibilityLabel="Share headline" onPress={() => shareNews(item)}>
                  <Ionicons name="share-social-outline" size={18} color={colors.muted} />
                </Pressable>
              </View>
              <Text numberOfLines={featured ? 3 : 2}
                style={{ color: colors.text, fontWeight: '900', fontSize: featured ? 20 : 16.5, lineHeight: featured ? 26 : 22, marginTop: 9 }}>
                {item.title}
              </Text>
              <Text numberOfLines={featured ? 3 : 2} style={{ color: colors.muted, marginTop: 6, lineHeight: 19 }}>
                {item.summary}
              </Text>
            </View>
          </PressableScale>
        );
      }} />
  );
}

export function NewsArticleScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const item: NewsItem = route.params.item;
  const q = useQuery({ queryKey: ['news'], queryFn: newsService.list });
  const related = (q.data ?? []).filter((n) => n.id !== item.id).slice(0, 4);
  const paragraphs = (item.summary ?? '').split(/\n\s*\n|\n/).map((s) => s.trim()).filter(Boolean);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 32 }}>
      <BrandHeader navigation={navigation} />
      <View>
        {item.image
          ? <CachedImage uri={item.image} widthPx={900} priority="high" style={{ width: '100%', height: 250 }} />
          : <View style={{ width: '100%', height: 170, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="newspaper-outline" size={48} color={colors.muted} /></View>}
        <Pressable onPress={() => navigation.goBack()} hitSlop={10} accessibilityLabel="Back"
          style={[styles.heroBack, { backgroundColor: colors.badgeBg }]}>
          <Ionicons name="arrow-back" size={21} color="#fff" />
        </Pressable>
        <Pressable onPress={() => shareNews(item)} hitSlop={10} accessibilityLabel="Share headline"
          style={[styles.heroShare, { backgroundColor: colors.badgeBg }]}>
          <Ionicons name="share-social-outline" size={20} color="#fff" />
        </Pressable>
      </View>

      <View style={{ padding: 18 }}>
        <View style={[styles.categoryPill, { backgroundColor: colors.accentSoft, borderColor: colors.glassBorder, alignSelf: 'flex-start' }]}>
          <Text style={{ color: colors.accent, fontSize: 10.5, fontWeight: '800' }}>{newsCategory(item).toUpperCase()}</Text>
        </View>
        <Text style={{ color: colors.text, fontSize: 25, fontWeight: '900', lineHeight: 32, marginTop: 11 }}>{item.title}</Text>
        <Text style={{ color: colors.muted, marginTop: 9, fontSize: 13 }}>
          {[item.age, item.reads ? `${item.reads} reads` : ''].filter(Boolean).join('  •  ')}
        </Text>

        {paragraphs.length ? paragraphs.map((para, i) => (
          <Text key={i} style={{ color: colors.text, marginTop: i === 0 ? 17 : 12, lineHeight: 25, fontSize: 16.5 }}>
            {para}
          </Text>
        )) : (
          <Text style={{ color: colors.muted, marginTop: 17, lineHeight: 24, fontSize: 16 }}>
            No summary was provided for this headline.
          </Text>
        )}

        <View style={[styles.summaryNote, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
          <Ionicons name="information-circle-outline" size={19} color={colors.accent} />
          <Text style={{ color: colors.muted, flex: 1, lineHeight: 19, fontSize: 13 }}>
            This is the complete summary provided by the news feed, shown inside MaxMovies.
          </Text>
        </View>

        <PressableScale onPress={() => shareNews(item)}
          style={{ backgroundColor: colors.accent, padding: 14, borderRadius: 26, alignItems: 'center', marginTop: 16, flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
          <Ionicons name="share-social-outline" size={17} color={colors.onAccent} />
          <Text style={{ color: colors.onAccent, fontWeight: '900' }}>Share Headline</Text>
        </PressableScale>

        {related.length ? (
          <>
            <Text style={{ color: colors.text, fontSize: 19, fontWeight: '900', marginTop: 28, marginBottom: 12 }}>More Headlines</Text>
            {related.map((n) => (
              <PressableScale key={n.id} onPress={() => navigation.replace('NewsArticle', { item: n })}
                style={[styles.relatedRow, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
                {n.image
                  ? <CachedImage uri={n.image} widthPx={220} style={{ width: 82, height: 64, borderRadius: 10 }} />
                  : <View style={{ width: 82, height: 64, borderRadius: 10, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="newspaper-outline" size={22} color={colors.muted} /></View>}
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '800', lineHeight: 19 }}>{n.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 11.5, marginTop: 4 }}>
                    {[newsCategory(n), n.age].filter(Boolean).join('  •  ')}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={17} color={colors.muted} />
              </PressableScale>
            ))}
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  bookCard: {
    borderRadius: 16, borderWidth: 1, padding: 10, marginBottom: 16,
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  coverFrame: { borderWidth: 1.5, borderRadius: 10, padding: 3, overflow: 'hidden' },
  heroFrame: {
    borderWidth: 1.5, borderRadius: 12, padding: 6,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 5,
  },
  backBtn: { paddingHorizontal: 16, paddingTop: 52, paddingBottom: 4, alignSelf: 'flex-start' },
  chapterRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    marginHorizontal: 16, padding: 12, borderRadius: 14, marginBottom: 9, borderWidth: 1,
  },
  chapterNum: {
    width: 38, height: 38, borderRadius: 19, borderWidth: 1.5,
    alignItems: 'center', justifyContent: 'center',
  },
  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 9,
    paddingHorizontal: 15, paddingVertical: 11, borderRadius: 26, borderWidth: 1,
  },
  sectionTitle: {
    fontFamily: SERIF, fontSize: 19, fontWeight: '700',
    paddingHorizontal: tokens.screenPad, marginBottom: 12,
  },
  bookmarkBtn: {
    position: 'absolute', top: 7, right: 7, width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  progressTrack: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: 4,
    backgroundColor: 'rgba(255,255,255,0.28)', overflow: 'hidden',
  },
  progressFill: { height: '100%' },
  roundAction: {
    width: 44, height: 44, borderRadius: 22, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  fontBtn: {
    minWidth: 44, height: 40, borderRadius: 20, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10,
  },
  newsCard: {
    borderRadius: 16, borderWidth: 1, marginHorizontal: tokens.screenPad,
    marginBottom: 14, overflow: 'hidden',
  },
  categoryPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  heroBack: {
    position: 'absolute', top: 52, left: 16, width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  heroShare: {
    position: 'absolute', top: 52, right: 16, width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  summaryNote: {
    flexDirection: 'row', gap: 10, alignItems: 'flex-start',
    padding: 13, borderRadius: 14, borderWidth: 1, marginTop: 20,
  },
  relatedRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    padding: 10, borderRadius: 14, borderWidth: 1, marginBottom: 10,
  },
});
