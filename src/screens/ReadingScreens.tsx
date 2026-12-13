import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, Image, TextInput, Linking, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { novelsService } from '../api/novelsService';
import { newsService } from '../api/newsService';
import { useTheme } from '../context/ThemeContext';
import { Loading, ErrorState, EmptyState } from '../components/ui';
import { store } from '../storage/store';
import type { Novel } from '../types';

export function NovelsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [text, setText] = useState('love');
  const [keyword, setKeyword] = useState('love');
  useEffect(() => { const t = setTimeout(() => setKeyword(text.trim() || 'love'), 500); return () => clearTimeout(t); }, [text]);
  const q = useQuery({ queryKey: ['novels', keyword], queryFn: () => novelsService.search(keyword) });
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 56 }}>
      <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900', paddingHorizontal: 16 }}>Novels</Text>
      <TextInput value={text} onChangeText={setText} placeholder="Search novels…" placeholderTextColor={colors.muted}
        style={{ margin: 16, paddingHorizontal: 16, paddingVertical: 13, borderRadius: 14, backgroundColor: colors.card,
          color: colors.text, borderWidth: 1, borderColor: colors.border }} />
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState message="Novel search failed." onRetry={() => q.refetch()} />
        : !q.data?.length ? <EmptyState message="No novels found." />
        : <FlatList data={q.data} keyExtractor={(n) => n.id} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
            renderItem={({ item: n }) => (
              <Pressable onPress={() => navigation.navigate('NovelChapters', { novel: n })}
                style={{ flexDirection: 'row', gap: 12, padding: 10, borderRadius: 14, borderWidth: 1, marginBottom: 10,
                  backgroundColor: colors.card, borderColor: colors.border }}>
                <Image source={{ uri: n.cover }} style={{ width: 62, height: 92, borderRadius: 10, backgroundColor: colors.surface }} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '800' }}>{n.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{n.author} • {n.totalChapters} chapters • ★ {n.score}</Text>
                  <Text numberOfLines={3} style={{ color: colors.muted, fontSize: 12, marginTop: 5 }}>{n.description}</Text>
                </View>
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
      <View style={{ flexDirection: 'row', gap: 14, padding: 16, paddingTop: 56 }}>
        <Image source={{ uri: novel.cover }} style={{ width: 84, height: 126, borderRadius: 12, backgroundColor: colors.card }} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontSize: 20, fontWeight: '900' }}>{novel.title}</Text>
          <Text style={{ color: colors.muted, marginTop: 4 }}>{novel.author}</Text>
          <Text style={{ color: colors.accent, marginTop: 2 }}>{(novel.genres ?? []).join(' • ')}</Text>
          {resumeChapter ? <Pressable onPress={() => navigation.navigate('Reader', { novel, chapterNumber: resumeChapter })}
            style={{ backgroundColor: colors.accent, alignSelf: 'flex-start', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 22, marginTop: 12 }}>
            <Text style={{ color: '#fff', fontWeight: '800' }}>Continue Chapter {resumeChapter}</Text></Pressable> : null}
        </View>
      </View>
      {novel.description ? <Text numberOfLines={4} style={{ color: colors.muted, paddingHorizontal: 16, lineHeight: 20 }}>{novel.description}</Text> : null}
      {q.isLoading ? <Loading label="Loading chapters…" />
        : q.isError ? <ErrorState message="Could not load chapters." onRetry={() => q.refetch()} />
        : !q.data?.length ? <EmptyState message="No chapters returned for this novel." />
        : <FlatList data={q.data} keyExtractor={(c) => c.id} contentContainerStyle={{ padding: 16 }}
            renderItem={({ item }) => (
              <Pressable onPress={() => navigation.navigate('Reader', { novel, chapterNumber: item.number })}
                style={{ padding: 14, borderRadius: 12, borderWidth: 1, marginBottom: 8, backgroundColor: colors.card, borderColor: colors.border }}>
                <Text style={{ color: colors.text, fontWeight: '600' }}>{item.title || `Chapter ${item.number}`}</Text>
              </Pressable>)} />}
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
  const bg = dark ? '#0B0F19' : '#FDFBF6'; const fg = dark ? '#E8EEF7' : '#1C2433';
  const changeFont = (n: number) => { const v = Math.min(26, Math.max(13, n)); setFont(v); store.setReaderFont(v); };
  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingTop: 52, paddingBottom: 10 }}>
        <Pressable onPress={() => navigation.goBack()}><Ionicons name="arrow-back" size={24} color={fg} /></Pressable>
        <Text numberOfLines={1} style={{ color: fg, fontWeight: '800', flex: 1 }}>{novel.title} • Ch. {chapterNumber}</Text>
        <Pressable onPress={() => changeFont(font - 1)}><Text style={{ color: fg, fontWeight: '800' }}>A−</Text></Pressable>
        <Pressable onPress={() => changeFont(font + 1)}><Text style={{ color: fg, fontWeight: '800', fontSize: 17 }}>A+</Text></Pressable>
        <Pressable onPress={() => setReaderDark(!dark)}><Ionicons name={dark ? 'sunny-outline' : 'moon-outline'} size={22} color={fg} /></Pressable>
      </View>
      {chapters.isLoading || content.isLoading ? <Loading label="Loading chapter…" />
        : !chapter ? <EmptyState message="This chapter was not found." />
        : content.isError ? <ErrorState message="Could not load this chapter." onRetry={() => content.refetch()} />
        : <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
            <Text style={{ color: fg, fontSize: font, lineHeight: font * 1.65 }}>{content.data}</Text>
          </ScrollView>}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 16 }}>
        <Pressable disabled={chapterNumber <= 1}
          onPress={() => navigation.replace('Reader', { novel, chapterNumber: chapterNumber - 1 })}
          style={{ opacity: chapterNumber <= 1 ? 0.35 : 1, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 22, backgroundColor: colors.accent }}>
          <Text style={{ color: '#fff', fontWeight: '800' }}>← Previous</Text></Pressable>
        <Pressable disabled={chapterNumber >= (chapters.data?.length ?? 0)}
          onPress={() => navigation.replace('Reader', { novel, chapterNumber: chapterNumber + 1 })}
          style={{ opacity: chapterNumber >= (chapters.data?.length ?? 0) ? 0.35 : 1, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 22, backgroundColor: colors.accent }}>
          <Text style={{ color: '#fff', fontWeight: '800' }}>Next →</Text></Pressable>
      </View>
    </View>
  );
}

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
