import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, Image, TextInput, Linking, FlatList, StyleSheet, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { novelsService } from '../api/novelsService';
import { newsService } from '../api/newsService';
import { useTheme } from '../context/ThemeContext';
import { Loading, ErrorState, EmptyState } from '../components/ui';
import { store } from '../storage/store';
import type { Novel } from '../types';

// Book-like design: system serif, framed covers, gold ornament accents.
const SERIF = 'serif';
const GOLD = '#C9A227';

function Ornament({ color = GOLD }: { color?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 8 }}>
      <View style={{ flex: 1, height: 1, backgroundColor: color, opacity: 0.55 }} />
      <Text style={{ color, fontSize: 13 }}>✦</Text>
      <View style={{ flex: 1, height: 1, backgroundColor: color, opacity: 0.55 }} />
    </View>
  );
}

export function NovelsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [text, setText] = useState('love');
  const [keyword, setKeyword] = useState('love');
  useEffect(() => { const t = setTimeout(() => setKeyword(text.trim() || 'love'), 500); return () => clearTimeout(t); }, [text]);
  const q = useQuery({ queryKey: ['novels', keyword], queryFn: () => novelsService.search(keyword) });
  const colW = (width - 16 * 2 - 14) / 2;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 56 }}>
      <View style={{ paddingHorizontal: 16 }}>
        <Text style={{ color: GOLD, fontFamily: SERIF, letterSpacing: 3, fontSize: 11, fontWeight: '700' }}>THE LIBRARY</Text>
        <Text style={{ color: colors.text, fontFamily: SERIF, fontSize: 34, fontWeight: '700', marginTop: 2 }}>Novels</Text>
        <Ornament />
        <TextInput value={text} onChangeText={setText} placeholder="Search the shelves…" placeholderTextColor={colors.muted}
          style={{ paddingHorizontal: 18, paddingVertical: 13, borderRadius: 26, backgroundColor: colors.card,
            color: colors.text, borderWidth: 1, borderColor: GOLD, fontFamily: SERIF, fontSize: 15 }} />
      </View>
      {q.isLoading ? <Loading label="Opening the library…" />
        : q.isError ? <ErrorState message="Novel search failed." onRetry={() => q.refetch()} />
        : !q.data?.length ? <EmptyState message="No novels found on these shelves." />
        : <FlatList data={q.data} keyExtractor={(n) => n.id} numColumns={2}
            columnWrapperStyle={{ gap: 14, paddingHorizontal: 16 }}
            contentContainerStyle={{ paddingTop: 18, paddingBottom: 28 }}
            renderItem={({ item: n }) => (
              <Pressable onPress={() => navigation.navigate('NovelChapters', { novel: n })}
                style={[styles.bookCard, { width: colW, backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={[styles.coverFrame, { borderColor: GOLD }]}>
                  {n.cover
                    ? <Image source={{ uri: n.cover }} resizeMode="cover" style={{ width: '100%', height: colW * 1.32, backgroundColor: colors.surface }} />
                    : <View style={{ width: '100%', height: colW * 1.32, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}>
                        <Ionicons name="book-outline" size={36} color={GOLD} /></View>}
                </View>
                <Text numberOfLines={2} style={{ color: colors.text, fontFamily: SERIF, fontWeight: '700', fontSize: 15, marginTop: 10, lineHeight: 19 }}>{n.title}</Text>
                <Text numberOfLines={1} style={{ color: colors.muted, fontFamily: SERIF, fontStyle: 'italic', fontSize: 12, marginTop: 3 }}>
                  by {n.author || 'Unknown author'}
                </Text>
                <Text style={{ color: GOLD, fontSize: 11, fontWeight: '700', marginTop: 6 }}>
                  {[n.totalChapters ? `${n.totalChapters} chapters` : '',
                    n.score && n.score !== '0' ? `★ ${n.score}` : ''].filter(Boolean).join('   •   ')}
                </Text>
                {n.genres?.length ? (
                  <Text numberOfLines={1} style={{ color: colors.accent, fontSize: 11, marginTop: 3 }}>{n.genres.join(' • ')}</Text>
                ) : null}
              </Pressable>)} />}
    </View>
  );
}

export function NovelChaptersScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const novel: Novel = route.params.novel;
  const q = useQuery({ queryKey: ['novelChapters', novel.id], queryFn: () => novelsService.chapters(novel.id) });
  const [resumeChapter, setResumeChapter] = useState<number | null>(null);
  useEffect(() => { store.getReading().then((l) => setResumeChapter(l.find((x) => x.novelId === novel.id)?.chapterNumber ?? null)); }, [novel.id]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Pressable onPress={() => navigation.goBack()} style={styles.backBtn} hitSlop={10}>
        <Ionicons name="arrow-back" size={24} color={colors.text} />
      </Pressable>
      <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
        <View style={{ alignItems: 'center', paddingHorizontal: 24, paddingTop: 8 }}>
          <View style={[styles.heroFrame, { borderColor: GOLD, backgroundColor: colors.card }]}>
            {novel.cover
              ? <Image source={{ uri: novel.cover }} resizeMode="cover" style={{ width: 150, height: 210, borderRadius: 6 }} />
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
            {[novel.totalChapters ? `${novel.totalChapters} chapters` : '',
              novel.score && novel.score !== '0' ? `★ ${novel.score}` : ''].filter(Boolean).join('   •   ')}
          </Text>
          {novel.genres?.length ? (
            <Text style={{ color: colors.accent, marginTop: 5, fontSize: 12, fontWeight: '600' }}>{novel.genres.join('  •  ')}</Text>
          ) : null}
          {resumeChapter ? (
            <Pressable onPress={() => navigation.navigate('Reader', { novel, chapterNumber: resumeChapter })}
              style={{ backgroundColor: colors.accent, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 26, marginTop: 16 }}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>Continue Chapter {resumeChapter}</Text>
            </Pressable>
          ) : null}
          {novel.description ? (
            <Text style={{ color: colors.muted, fontFamily: SERIF, fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 16 }}>
              {novel.description}
            </Text>
          ) : null}
        </View>
        <View style={{ paddingHorizontal: 16, marginTop: 20 }}>
          <Text style={{ color: colors.text, fontFamily: SERIF, fontSize: 19, fontWeight: '700' }}>Contents</Text>
          <Ornament />
        </View>
        {q.isLoading ? <Loading label="Loading chapters…" />
          : q.isError ? <ErrorState message="Could not load chapters." onRetry={() => q.refetch()} />
          : !q.data?.length ? <EmptyState message="No chapters returned for this novel." />
          : q.data.map((item) => {
              const isResume = resumeChapter === item.number;
              return (
                <Pressable key={item.id}
                  onPress={() => navigation.navigate('Reader', { novel, chapterNumber: item.number })}
                  style={[styles.chapterRow, {
                    backgroundColor: colors.card,
                    borderColor: isResume ? GOLD : colors.border,
                    borderWidth: isResume ? 1.5 : 1,
                  }]}>
                  <View style={[styles.chapterNum, { borderColor: GOLD }]}>
                    <Text style={{ color: GOLD, fontFamily: SERIF, fontWeight: '700', fontSize: 13 }}>{item.number}</Text>
                  </View>
                  <Text numberOfLines={2} style={{ color: colors.text, fontFamily: SERIF, fontSize: 15, flex: 1, lineHeight: 20 }}>
                    {item.title || `Chapter ${item.number}`}
                  </Text>
                  {isResume ? <Text style={{ color: GOLD, fontSize: 10, fontWeight: '800' }}>READING</Text> : null}
                  <Ionicons name="chevron-forward" size={17} color={colors.muted} />
                </Pressable>
              );
            })}
        <View style={{ height: 20 }} />
      </ScrollView>
    </View>
  );
}

export function ReaderScreen({ route, navigation }: any) {
  const { colors, isDark } = useTheme();
  const novel: Novel = route.params.novel;
  const chapterNumber: number = route.params.chapterNumber;
  const [font, setFont] = useState(17);
  const [readerDark, setReaderDark] = useState<boolean | null>(null);
  useEffect(() => { store.getReaderFont().then(setFont); }, []);
  const chapters = useQuery({ queryKey: ['novelChapters', novel.id], queryFn: () => novelsService.chapters(novel.id) });
  const chapter = (chapters.data ?? []).find((c) => c.number === chapterNumber);
  const content = useQuery({
    queryKey: ['novelChapter', chapter?.fileUrl], enabled: !!chapter,
    queryFn: () => novelsService.chapter(chapter!.fileUrl),
  });
  useEffect(() => {
    store.saveReading({ novelId: novel.id, title: novel.title, cover: novel.cover, chapterNumber, updatedAt: Date.now() });
  }, [chapterNumber]);
  const dark = readerDark ?? isDark;
  const bg = dark ? '#0B0F19' : '#FDF8EC'; const fg = dark ? '#EDE6D6' : '#2A2118';
  const muted = dark ? '#9AA7B8' : '#8A7A5F';
  const changeFont = (n: number) => { const v = Math.min(26, Math.max(13, n)); setFont(v); store.setReaderFont(v); };
  const paragraphs = (content.data ?? '').split(/\n\s*\n|\n/).map((s) => s.trim()).filter(Boolean);
  const first = paragraphs[0] ?? '';
  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingTop: 52, paddingBottom: 8 }}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8}><Ionicons name="arrow-back" size={24} color={fg} /></Pressable>
        <Text numberOfLines={1} style={{ color: fg, fontFamily: SERIF, fontWeight: '700', flex: 1 }}>{novel.title}</Text>
        <Pressable hitSlop={8} onPress={() => changeFont(font - 1)}><Text style={{ color: fg, fontFamily: SERIF, fontWeight: '700' }}>A−</Text></Pressable>
        <Pressable hitSlop={8} onPress={() => changeFont(font + 1)}><Text style={{ color: fg, fontFamily: SERIF, fontWeight: '700', fontSize: 18 }}>A+</Text></Pressable>
        <Pressable hitSlop={8} onPress={() => setReaderDark(!dark)}>
          <Ionicons name={dark ? 'sunny-outline' : 'moon-outline'} size={22} color={fg} />
        </Pressable>
      </View>
      {chapters.isLoading || content.isLoading ? <Loading label="Loading chapter…" />
        : !chapter ? <EmptyState message="This chapter was not found." />
        : content.isError ? <ErrorState message="Could not load this chapter." onRetry={() => content.refetch()} />
        : (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 10, paddingBottom: 44 }}>
            <Text style={{ color: GOLD, fontFamily: SERIF, letterSpacing: 3, fontSize: 11, fontWeight: '700', textAlign: 'center' }}>
              CHAPTER {chapterNumber}
            </Text>
            {chapter.title ? (
              <Text style={{ color: fg, fontFamily: SERIF, fontSize: 22, fontWeight: '700', textAlign: 'center', lineHeight: 29, marginTop: 8 }}>
                {chapter.title}
              </Text>
            ) : null}
            <View style={{ paddingHorizontal: 40 }}><Ornament /></View>
            {first ? (
              <Text style={{ color: fg, fontFamily: SERIF, fontSize: font, lineHeight: font * 1.75, marginTop: 8 }}>
                <Text style={{ color: GOLD, fontSize: font * 2.1, fontWeight: '700' }}>{first.charAt(0)}</Text>
                {first.slice(1)}
              </Text>
            ) : null}
            {paragraphs.slice(1).map((para, i) => (
              <Text key={i} style={{ color: fg, fontFamily: SERIF, fontSize: font, lineHeight: font * 1.75, marginTop: font * 0.9, textAlign: 'justify' }}>
                {para}
              </Text>
            ))}
            <View style={{ paddingHorizontal: 40, marginTop: 26 }}><Ornament /></View>
            <Text style={{ color: muted, fontFamily: SERIF, fontStyle: 'italic', textAlign: 'center', fontSize: 12 }}>
              End of Chapter {chapterNumber}
            </Text>
          </ScrollView>
        )}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 16, gap: 12 }}>
        <Pressable disabled={chapterNumber <= 1}
          onPress={() => navigation.replace('Reader', { novel, chapterNumber: chapterNumber - 1 })}
          style={{ opacity: chapterNumber <= 1 ? 0.35 : 1, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 22,
            borderWidth: 1, borderColor: GOLD }}>
          <Text style={{ color: fg, fontFamily: SERIF, fontWeight: '700' }}>← Previous</Text></Pressable>
        <Pressable disabled={chapterNumber >= (chapters.data?.length ?? 0)}
          onPress={() => navigation.replace('Reader', { novel, chapterNumber: chapterNumber + 1 })}
          style={{ opacity: chapterNumber >= (chapters.data?.length ?? 0) ? 0.35 : 1, paddingHorizontal: 18, paddingVertical: 11,
            borderRadius: 22, backgroundColor: colors.accent }}>
          <Text style={{ color: '#fff', fontFamily: SERIF, fontWeight: '700' }}>Next Chapter →</Text></Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bookCard: {
    borderRadius: 16, borderWidth: 1, padding: 10, marginBottom: 16,
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  coverFrame: { borderWidth: 1.5, borderRadius: 10, padding: 3 },
  heroFrame: {
    borderWidth: 1.5, borderRadius: 12, padding: 6,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 5,
  },
  backBtn: { paddingHorizontal: 16, paddingTop: 52, paddingBottom: 4, alignSelf: 'flex-start' },
  chapterRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    marginHorizontal: 16, padding: 12, borderRadius: 14, marginBottom: 9,
  },
  chapterNum: {
    width: 38, height: 38, borderRadius: 19, borderWidth: 1.5,
    alignItems: 'center', justifyContent: 'center',
  },
});

export function NewsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const q = useQuery({ queryKey: ['news'], queryFn: newsService.list });
  if (q.isLoading) return <View style={{ flex: 1, backgroundColor: colors.bg }}><Loading label="Loading news…" /></View>;
  if (q.isError) return <View style={{ flex: 1, backgroundColor: colors.bg }}><ErrorState message="News is unavailable right now." onRetry={() => q.refetch()} /></View>;
  return (
    <FlatList data={q.data ?? []} keyExtractor={(n) => n.id} style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16, paddingTop: 56 }}
      ListHeaderComponent={<Text style={{ color: colors.text, fontSize: 26, fontWeight: '900', marginBottom: 14 }}>News</Text>}
      ListEmptyComponent={<EmptyState message="No news returned right now." />}
      renderItem={({ item }) => (
        <Pressable onPress={() => navigation.navigate('NewsArticle', { item })}
          style={{ borderRadius: 16, borderWidth: 1, marginBottom: 14, overflow: 'hidden', backgroundColor: colors.card, borderColor: colors.border }}>
          {item.image ? <Image source={{ uri: item.image }} style={{ width: '100%', height: 170 }} resizeMode="cover" /> : null}
          <View style={{ padding: 14 }}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>{item.title}</Text>
            <Text numberOfLines={2} style={{ color: colors.muted, marginTop: 6, lineHeight: 19 }}>{item.summary}</Text>
            <Text style={{ color: colors.accent, fontSize: 12, marginTop: 8, fontWeight: '700' }}>{item.age}</Text>
          </View>
        </Pressable>)} />
  );
}

export function NewsArticleScreen({ route }: any) {
  const { colors } = useTheme();
  const item = route.params.item;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }}>
      {item.image ? <Image source={{ uri: item.image }} style={{ width: '100%', height: 240 }} resizeMode="cover" /> : null}
      <View style={{ padding: 18 }}>
        <Text style={{ color: colors.text, fontSize: 24, fontWeight: '900', lineHeight: 31 }}>{item.title}</Text>
        <Text style={{ color: colors.muted, marginTop: 8 }}>{item.age}{item.reads ? ` • ${item.reads} reads` : ''}</Text>
        <Text style={{ color: colors.text, marginTop: 16, lineHeight: 24, fontSize: 16 }}>{item.summary}</Text>
        <Text style={{ color: colors.muted, marginTop: 18, fontSize: 12 }}>
          The news feed provides the headline and summary; the full article is on the original publisher's page.
        </Text>
        {item.href ? <Pressable onPress={() => Linking.openURL(item.href)}
          style={{ backgroundColor: colors.accent, padding: 14, borderRadius: 26, alignItems: 'center', marginTop: 14 }}>
          <Text style={{ color: '#fff', fontWeight: '900' }}>Read Full Article</Text></Pressable> : null}
      </View>
    </ScrollView>
  );
}
