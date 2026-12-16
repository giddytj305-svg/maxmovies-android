import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';

/**
 * Animated splash overlay (Concept 8 "Lightning M", Max's pick 2026-12-16).
 *
 * The native splash (app.json `splash`: same mark on #070B18) covers app
 * start, so there is no white flash. This overlay renders on the first JS
 * frame with the identical background colour and mark, animates the logo
 * (scale-in + blue glow pulse), fades the wordmark/tagline up, runs a
 * shimmer loading bar, then fades out revealing Home, which has been
 * loading underneath the whole time. Total ~1.6s. RN Animated API only,
 * native-driver transforms/opacity — safe on Android 7 / low-end phones.
 */
export const SPLASH_BG = '#070B18';

export default function AnimatedSplash({ onFinish }: { onFinish: () => void }) {
  const logoScale = useRef(new Animated.Value(0.82)).current;
  const logoOpacity = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;
  const wordOpacity = useRef(new Animated.Value(0)).current;
  const wordY = useRef(new Animated.Value(14)).current;
  const barScale = useRef(new Animated.Value(0)).current;
  const rootOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const anim = Animated.sequence([
      Animated.parallel([
        Animated.timing(logoOpacity, { toValue: 1, duration: 260, useNativeDriver: true }),
        Animated.spring(logoScale, {
          toValue: 1, friction: 6, tension: 90, useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.timing(glow, { toValue: 1, duration: 520, easing: Easing.out(Easing.quad), useNativeDriver: true }),
          Animated.timing(glow, { toValue: 0.45, duration: 520, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        ]),
        Animated.timing(barScale, {
          toValue: 1, duration: 1050, delay: 120,
          easing: Easing.inOut(Easing.quad), useNativeDriver: true,
        }),
        Animated.parallel([
          Animated.timing(wordOpacity, { toValue: 1, duration: 420, delay: 300, useNativeDriver: true }),
          Animated.timing(wordY, {
            toValue: 0, duration: 420, delay: 300,
            easing: Easing.out(Easing.cubic), useNativeDriver: true,
          }),
        ]),
      ]),
      Animated.delay(180),
      Animated.timing(rootOpacity, { toValue: 0, duration: 320, useNativeDriver: true }),
    ]);
    anim.start(({ finished }) => { if (finished) onFinish(); });
    return () => anim.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Animated.View style={[styles.root, { opacity: rootOpacity }]} pointerEvents="auto">
      <View style={styles.center}>
        <Animated.View
          style={[
            styles.glow,
            { opacity: glow, transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.18] }) }] },
          ]}
        />
        <Animated.View style={{ opacity: logoOpacity, transform: [{ scale: logoScale }] }}>
          <Image
            source={require('../../assets/splash-icon.png')}
            style={styles.logo}
            resizeMode="contain"
            accessibilityLabel="MaxMovies"
          />
        </Animated.View>
        <Animated.View style={{ opacity: wordOpacity, transform: [{ translateY: wordY }], alignItems: 'center' }}>
          <Text style={styles.wordmark}>
            Max<Text style={styles.wordmarkAccent}>Movies</Text>
          </Text>
          <Text style={styles.tagline}>Movies · Series · Live TV · Sports</Text>
        </Animated.View>
      </View>
      <View style={styles.barTrack}>
        <Animated.View style={[styles.barFill, { transform: [{ scaleX: barScale }] }]} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: SPLASH_BG,
    zIndex: 999,
    elevation: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: { alignItems: 'center', justifyContent: 'center' },
  glow: {
    position: 'absolute',
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: 'rgba(0,110,255,0.28)',
    top: -70,
  },
  logo: { width: 210, height: 210 },
  wordmark: { color: '#FFFFFF', fontSize: 34, fontWeight: '800', letterSpacing: 0.5, marginTop: 6 },
  wordmarkAccent: { color: '#2F9BFF' },
  tagline: { color: '#8FA8C8', fontSize: 13, marginTop: 6, letterSpacing: 1.2 },
  barTrack: {
    position: 'absolute',
    bottom: 64,
    width: 150,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(120,170,255,0.18)',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
    height: '100%',
    borderRadius: 2,
    backgroundColor: '#2F9BFF',
    transformOrigin: 'left',
  },
});
