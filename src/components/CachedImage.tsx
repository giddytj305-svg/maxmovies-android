import React, { useEffect, useRef, useState } from 'react';
import { Animated, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { sizedImageUri } from '../images';

// Poster/thumbnail with persistent disk cache (expo-image), CDN-sized
// source, shimmer placeholder while loading, and one retry against the
// original full-size URL if the resized variant fails. Posters therefore
// paint instantly on revisit and never sit blank (v1.2.0).
export function CachedImage({ uri, widthPx = 240, style, contentFit = 'cover', priority = 'normal', recyclingKey }: {
  uri?: string | null;
  /** Target pixel width for CDN sizing (card width x ~2.5). */
  widthPx?: number;
  style?: any;
  contentFit?: 'cover' | 'contain' | 'fill';
  priority?: 'low' | 'normal' | 'high';
  recyclingKey?: string;
}) {
  const { colors } = useTheme();
  const sized = sizedImageUri(uri, widthPx);
  const [src, setSrc] = useState(sized);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => { setSrc(sized); setLoaded(false); setFailed(false); }, [sized]);
  useEffect(() => {
    if (loaded || failed) return;
    const anim = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 0.9, duration: 650, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0.45, duration: 650, useNativeDriver: true }),
    ]));
    anim.start();
    return () => anim.stop();
  }, [loaded, failed, opacity]);

  if (!uri || failed) {
    return (
      <View style={[style, { backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }]}>
        <Ionicons name="film-outline" size={28} color={colors.muted} />
      </View>
    );
  }
  return (
    <View style={[style, { backgroundColor: colors.card, overflow: 'hidden' }]}>
      {!loaded ? (
        <Animated.View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.surface, opacity }} />
      ) : null}
      <Image
        source={{ uri: src }}
        style={{ width: '100%', height: '100%' }}
        contentFit={contentFit}
        cachePolicy="memory-disk"
        priority={priority}
        recyclingKey={recyclingKey ?? src}
        transition={160}
        onLoad={() => setLoaded(true)}
        onError={() => {
          // Resized variant failed: retry once with the original URL.
          if (src !== uri) { setSrc(uri); } else { setFailed(true); }
        }}
      />
    </View>
  );
}
