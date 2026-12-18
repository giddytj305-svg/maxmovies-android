// Offline Drama portrait player (Max, 2026-12-17): downloaded drama
// episodes play full-screen vertical, TikTok-style — swipe up/down
// between downloaded episodes of the same series folder, auto-advance
// on end, tap to pause/play. One expo-video player created once,
// source swapped via replace() (PlayerScreen/DramaScreen rule).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, Pressable, FlatList, Image, useWindowDimensions,
  type ViewToken,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { useImmersive } from '../immersive';

export interface OfflineDramaEpisode {
  key: string; title: string; season: number; episode: number;
  fileUri: string; label?: string; cover?: string;
}

export default function OfflineDramaScreen({ route, navigation }: any) {
  const { title, cover, episodes, index: startIndex } = route.params as {
    title: string; cover?: string; episodes: OfflineDramaEpisode[]; index: number;
  };
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  useImmersive(isFocused);
  const [active, setActive] = useState(Math.min(startIndex || 0, Math.max(0, episodes.length - 1)));
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const listRef = useRef<FlatList<OfflineDramaEpisode>>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  const player = useVideoPlayer(null, (pl) => {
    try { pl.loop = false; pl.timeUpdateEventInterval = 0.5; } catch { /* not ready */ }
  });

  const loadEpisode = useCallback((i: number) => {
    const ep = episodes[i];
    if (!ep) return;
    try {
      player.replace({ uri: ep.fileUri, useCaching: false } as any);
      setProgress(0);
      if (!paused) player.play();
    } catch { /* status surfaces via blank frame; user can swipe/back */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodes, player]);

  useEffect(() => { loadEpisode(active); }, [active, loadEpisode]);
  useEffect(() => {
    if (!isFocused) { try { player.pause(); } catch { /* noop */ } }
    else if (!paused) { try { player.play(); } catch { /* noop */ } }
  }, [isFocused, paused, player]);

  useEffect(() => {
    const timeSub = player.addListener('timeUpdate', ({ currentTime }: any) => {
      const dur = player.duration || 0;
      setProgress(dur > 0 ? Math.min(1, currentTime / dur) : 0);
    });
    const endSub = player.addListener('playToEnd', () => {
      const next = activeRef.current + 1;
      if (next < episodes.length) {
        listRef.current?.scrollToIndex({ index: next, animated: true });
        setActive(next);
      }
    });
    return () => { timeSub.remove(); endSub.remove(); };
  }, [player, episodes.length]);

  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems.find((v) => v.isViewable);
    if (first && typeof first.index === 'number' && first.index !== activeRef.current) {
      setActive(first.index);
      setPaused(false);
    }
  }).current;

  const togglePause = () => {
    setPaused((p) => {
      try { if (p) player.play(); else player.pause(); } catch { /* noop */ }
      return !p;
    });
  };

  if (!episodes.length) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Text style={{ color: '#fff', fontWeight: '800', textAlign: 'center' }}>
          No downloaded episodes to play offline.
        </Text>
        <Pressable onPress={() => navigation.goBack()} style={{ marginTop: 16 }}>
          <Text style={{ color: '#2F7CFF', fontWeight: '900' }}>Go back</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <FlatList
        ref={listRef}
        data={episodes}
        keyExtractor={(e) => e.key}
        pagingEnabled
        showsVerticalScrollIndicator={false}
        initialScrollIndex={active}
        getItemLayout={(_, i) => ({ length: height, offset: height * i, index: i })}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 70 }}
        windowSize={3}
        renderItem={({ item, index: i }) => (
          <Pressable onPress={togglePause} style={{ width, height, backgroundColor: '#000' }}>
            {i === active ? (
              <VideoView player={player} style={{ width, height }} contentFit="cover"
                nativeControls={false} />
            ) : item.cover || cover ? (
              <Image source={{ uri: item.cover || cover }} style={{ width, height, opacity: 0.55 }}
                resizeMode="cover" />
            ) : null}
            {i === active && paused ? (
              <View style={{
                position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
                alignItems: 'center', justifyContent: 'center',
              }}>
                <View style={{
                  width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(0,0,0,0.55)',
                  alignItems: 'center', justifyContent: 'center',
                }}>
                  <Ionicons name="play" size={32} color="#fff" />
                </View>
              </View>
            ) : null}
            <View style={{
              position: 'absolute', left: 14, right: 14,
              bottom: insets.bottom + 22,
            }}>
              <Text numberOfLines={2} style={{ color: '#fff', fontSize: 16, fontWeight: '900' }}>
                {item.title || title}
              </Text>
              <Text style={{ color: '#B9C6E4', fontSize: 12.5, fontWeight: '700', marginTop: 3 }}>
                {`S${item.season || 1} • Episode ${item.episode} • Offline${item.label ? ` • ${item.label}` : ''}  (${i + 1}/${episodes.length})`}
              </Text>
            </View>
          </Pressable>
        )}
      />
      {/* Progress + chrome over the active page */}
      <View style={{
        position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 8,
        height: 3, backgroundColor: 'rgba(255,255,255,0.25)',
      }}>
        <View style={{ height: 3, backgroundColor: '#2F7CFF', width: `${progress * 100}%` }} />
      </View>
      <Pressable onPress={() => navigation.goBack()} hitSlop={10} accessibilityLabel="Close offline drama"
        style={{
          position: 'absolute', top: insets.top + 10, left: 14,
          width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.5)',
          alignItems: 'center', justifyContent: 'center',
        }}>
        <Ionicons name="chevron-back" size={22} color="#fff" />
      </Pressable>
      <View style={{
        position: 'absolute', top: insets.top + 16, alignSelf: 'center',
        paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12,
        backgroundColor: 'rgba(0,0,0,0.5)',
      }}>
        <Text style={{ color: '#fff', fontSize: 11, fontWeight: '900' }}>OFFLINE DRAMA</Text>
      </View>
    </View>
  );
}
