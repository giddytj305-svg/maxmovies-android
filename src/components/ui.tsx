import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, Image, ActivityIndicator, StyleSheet, FlatList, Animated, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { useFocusEffect } from '@react-navigation/native';
import { tokens } from '../theme';
import type { ProgressEntry, Title } from '../types';
import { onNotificationsChanged, unreadNotificationCount } from '../storage/notifications';
import { CachedImage } from './CachedImage';
import { prefetchImages } from '../images';

/** Press feedback: subtle scale-down. Cheap (transform only), Android 7 safe. */
export function PressableScale({ children, style, ...rest }: React.ComponentProps<typeof Pressable>) {
  return (
    <Pressable
      {...rest}
      style={(state) => [
        typeof style === 'function' ? (style as any)(state) : style,
        state.pressed ? { transform: [{ scale: 0.97 }], opacity: 0.92 } : null,
      ]}>
      {children as any}
    </Pressable>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  const { colors } = useTheme();
  // Clean branded loading only — background mechanics (sources, probes,
  // failover) are never described to the user (Max, 2026-12-16).
  return <View style={styles.center}>
    <Text style={{ color: colors.accent, fontSize: 22, fontWeight: '900', marginBottom: 16 }}>MaxMovies</Text>
    <ActivityIndicator color={colors.accent} size="large" />
    <Text style={{ color: colors.muted, marginTop: 10 }}>{label}</Text></View>;
}

/** Retry button with visible loading (Max, 2026-12-19): tapping shows a
 *  spinner + "Retrying…" and disables the button until the retry settles
 *  (minimum 700ms so the feedback is always seen, like YouTube). */
export function RetryButton({ onRetry, label = 'Retry', compact, style, textStyle }: {
  onRetry: () => unknown; label?: string; compact?: boolean; style?: any; textStyle?: any;
}) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const press = async () => {
    if (busy) return;
    setBusy(true);
    const started = Date.now();
    try { await onRetry(); } catch { /* error state re-renders itself */ }
    const wait = 700 - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (mounted.current) setBusy(false);
  };
  return (
    <PressableScale onPress={press} disabled={busy} accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }}
      style={[compact
        ? { paddingHorizontal: 12, paddingVertical: 6 }
        : { paddingHorizontal: 22, paddingVertical: 9 },
        { borderRadius: 999, backgroundColor: colors.accent, opacity: busy ? 0.75 : 1,
          flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }, style]}>
      {busy ? <ActivityIndicator size="small" color={colors.onAccent} /> : null}
      <Text style={[{ color: colors.onAccent, fontWeight: '800', fontSize: compact ? 12 : undefined }, textStyle]}>
        {busy ? 'Retrying…' : label}
      </Text>
    </PressableScale>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { colors } = useTheme();
  return <View style={styles.center}>
    <View style={[styles.stateCard, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
      <Ionicons name="cloud-offline-outline" size={44} color={colors.muted} />
      <Text style={{ color: colors.text, marginTop: 10, textAlign: 'center', lineHeight: 20 }}>{message}</Text>
      {onRetry ? <RetryButton onRetry={onRetry} style={{ marginTop: 14 }} /> : null}
    </View>
  </View>;
}
/** Small inline offline banner — never replaces the page. */
export function OfflineBanner({ message, onRetry, style }: {
  message?: string; onRetry?: () => void; style?: any;
}) {
  const { colors } = useTheme();
  return (
    <View style={[{
      flexDirection: 'row', alignItems: 'center', gap: 9,
      marginHorizontal: 12, marginTop: 10, paddingHorizontal: 12, paddingVertical: 9,
      borderRadius: 14, borderWidth: 1,
      backgroundColor: colors.glass, borderColor: colors.glassBorder,
    }, style]}>
      <Ionicons name="cloud-offline-outline" size={19} color={colors.muted} />
      <Text style={{ color: colors.text, flex: 1, fontSize: 12.5, lineHeight: 17, fontWeight: '600' }}>
        {message ?? 'No internet connection. Showing what is saved on this phone.'}
      </Text>
      {onRetry ? <RetryButton compact onRetry={onRetry} /> : null}
    </View>
  );
}
export function EmptyState({ message, icon = 'film-outline', actionLabel, onAction }: {
  message: string; icon?: string; actionLabel?: string; onAction?: () => void;
}) {
  const { colors } = useTheme();
  return <View style={styles.center}>
    <View style={[styles.stateCard, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
      <Ionicons name={icon as any} size={40} color={colors.muted} />
      <Text style={{ color: colors.muted, marginTop: 10, textAlign: 'center', lineHeight: 20 }}>{message}</Text>
      {actionLabel && onAction ? <RetryButton onRetry={onAction} label={actionLabel} style={{ marginTop: 14 }} /> : null}
    </View>
  </View>;
}

/** Pulsing placeholder block (opacity only — no blur, low-end safe). */
export function Skeleton({ width, height, radius = tokens.radiusPoster, style }: {
  width: number | string; height: number; radius?: number; style?: any;
}) {
  const { colors } = useTheme();
  const opacity = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    const anim = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 0.9, duration: 650, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0.45, duration: 650, useNativeDriver: true }),
    ]));
    anim.start();
    return () => anim.stop();
  }, [opacity]);
  return <Animated.View style={[{ width: width as any, height, borderRadius: radius, backgroundColor: colors.card, opacity }, style]} />;
}
export function SkeletonRow({ cardWidth = 96 }: { cardWidth?: number }) {
  return <View style={{ flexDirection: 'row', paddingHorizontal: tokens.screenPad, gap: tokens.railGap }}>
    {[0, 1, 2, 3, 4].map((i) => (
      <View key={i}>
        <Skeleton width={cardWidth} height={cardWidth * tokens.posterAspect} />
        <Skeleton width={cardWidth * 0.8} height={11} radius={5} style={{ marginTop: 8 }} />
        <Skeleton width={cardWidth * 0.55} height={10} radius={5} style={{ marginTop: 5 }} />
      </View>
    ))}
  </View>;
}
export function SkeletonGrid({ columns = 3, rows = 3, cardWidth }: { columns?: number; rows?: number; cardWidth: number }) {
  return <View style={{ padding: tokens.screenPad, gap: 18 }}>
    {Array.from({ length: rows }, (_, r) => (
      <View key={r} style={{ flexDirection: 'row', gap: tokens.railGap }}>
        {Array.from({ length: columns }, (_, c) => (
          <View key={c}>
            <Skeleton width={cardWidth} height={cardWidth * tokens.posterAspect} />
            <Skeleton width={cardWidth * 0.8} height={11} radius={5} style={{ marginTop: 8 }} />
          </View>
        ))}
      </View>
    ))}
  </View>;
}

/** Dark pill + gold star, overlaid on poster artwork (sketch rating badge). */
export function RatingBadge({ rating, style }: { rating?: string; style?: any }) {
  const { colors } = useTheme();
  if (!rating || rating === '0' || rating === '0.0') return null;
  return (
    <View style={[styles.badge, { backgroundColor: colors.badgeBg }, style]}>
      <Ionicons name="star" size={10} color={colors.gold} />
      <Text style={{ color: '#fff', fontSize: 10.5, fontWeight: '800' }}>{rating}</Text>
    </View>
  );
}

export function Chip({ label, active, onPress, icon, chevron }: {
  label: string; active?: boolean; onPress: () => void; icon?: string; chevron?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      style={[styles.chip, {
        backgroundColor: active ? colors.accent : colors.glass,
        borderColor: active ? colors.accent : colors.glassBorder,
        shadowColor: colors.accent, shadowOpacity: active ? 0.55 : 0,
        shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: active ? 6 : 0,
      }]}>
      {icon ? <Ionicons name={icon as any} size={17} color={active ? colors.onAccent : colors.accent} /> : null}
      <Text numberOfLines={1} style={{ color: active ? colors.onAccent : colors.text, fontWeight: '800', fontSize: 13.5, lineHeight: 17, includeFontPadding: false }}>{label}</Text>
      {chevron ? <Ionicons name="chevron-down" size={14} color={active ? colors.onAccent : colors.muted} /> : null}
    </PressableScale>
  );
}

/** Horizontal chip row with a FIXED height. A bare horizontal ScrollView
 *  in a flex column next to a FlatList gets shrunk below its content on
 *  Android, so stacked rows overlapped each other (Series catalog bug,
 *  Max 2026-12-19: Popular row sat on top of All/Movies/Series). Pinning
 *  height + flexGrow/flexShrink 0 keeps every row fully visible. */
export function ChipRow({ children, paddingTop = 0, paddingBottom = 0,
  paddingHorizontal = tokens.screenPad, gap = 9, style }: {
  children: React.ReactNode; paddingTop?: number; paddingBottom?: number;
  paddingHorizontal?: number; gap?: number; style?: any;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}
      style={[{ flexGrow: 0, flexShrink: 0, height: 42 + paddingTop + paddingBottom }, style]}
      contentContainerStyle={{
        paddingHorizontal, gap, paddingTop, paddingBottom, alignItems: 'center',
      }}>
      {children}
    </ScrollView>
  );
}

export function PosterCard({ item, onPress, width = 96 }: { item: Title; onPress: () => void; width?: number }) {
  const { colors } = useTheme();
  return (
    <PressableScale onPress={onPress} style={{ width }} accessibilityLabel={item.title}>
      <View style={{ width, height: width * tokens.posterAspect, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
        <CachedImage uri={item.cover} widthPx={Math.round(width * 2.6)} recyclingKey={item.id}
          style={{ width: '100%', height: '100%' }} />
        <RatingBadge rating={item.rating} style={{ position: 'absolute', top: 6, left: 6 }} />
        <View style={{ position: 'absolute', bottom: 6, right: 6, width: 24, height: 24, borderRadius: 12,
          backgroundColor: 'rgba(2,8,23,0.72)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)',
          alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="play" size={12} color="#fff" style={{ marginLeft: 1.5 }} />
        </View>
      </View>
      <Text numberOfLines={2} style={{ color: colors.text, fontSize: 12.5, fontWeight: '700', marginTop: 6, lineHeight: 15.5, height: 31 }}>{item.title}</Text>
    </PressableScale>
  );
}

/** Section header + horizontal poster rail. */
export function Rail({ title, items, onPressItem, onSeeAll, badge }: {
  title: string; items: Title[]; onPressItem: (t: Title) => void;
  onSeeAll?: () => void; badge?: string;
}) {
  // Warm disk cache for the whole rail so scrolling never hits blanks.
  useEffect(() => { prefetchImages((items ?? []).map((i) => i.cover), 220); }, [items]);
  if (!items?.length) return null;
  const { colors } = useTheme();
  const t = title.toLowerCase();
  const icon = t.includes('trend') ? 'flame' : t.includes('series') ? 'tv'
    : t.includes('popular') || t.includes('top') ? 'trophy' : 'film';
  const iconColor = icon === 'flame' ? '#FF7A1A' : icon === 'trophy' ? colors.gold : colors.accent;
  return (
    <View style={{ marginTop: 20 }}>
      <SectionHeader title={title} onSeeAll={onSeeAll} badge={badge} icon={icon} iconColor={iconColor} />
      <FlatList horizontal data={items} keyExtractor={(i, idx) => `${i.id}-${idx}`}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 12, gap: 10 }}
        initialNumToRender={6} maxToRenderPerBatch={6} windowSize={7} removeClippedSubviews
        renderItem={({ item }) => <PosterCard item={item} width={82} onPress={() => onPressItem(item)} />} />
    </View>
  );
}

/** Continue Watching wide card (mockup): thumb + play, title, S/E + time
 *  left, progress bar, overflow icon. Vector icons only. */
export function ContinueWatchingCard({ item, onPress, width = 336 }: {
  item: ProgressEntry; onPress: () => void; width?: number;
}) {
  const { colors } = useTheme();
  const pct = item.durationSec ? Math.min(100, (item.positionSec / item.durationSec) * 100) : 0;
  const leftMin = item.durationSec ? Math.max(0, Math.round((item.durationSec - item.positionSec) / 60)) : 0;
  const sub = [item.isSeries ? `S${item.season} \u2022 E${item.episode}` : 'Movie', leftMin ? `${leftMin} min left` : '']
    .filter(Boolean).join('   ');
  return (
    <PressableScale onPress={onPress} accessibilityLabel={`Continue ${item.title}`}
      style={{ width, height: 92, flexDirection: 'row', borderRadius: 14, overflow: 'hidden',
        backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.glassBorder }}>
      <View style={{ width: 132, height: 92, backgroundColor: colors.card }}>
        <CachedImage uri={item.cover} widthPx={360} recyclingKey={item.id} style={{ width: '100%', height: '100%' }} />
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(2,8,23,0.62)',
            alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.75)' }}>
            <Ionicons name="play" size={17} color="#fff" style={{ marginLeft: 2 }} />
          </View>
        </View>
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3.5, backgroundColor: 'rgba(255,255,255,0.25)' }}>
          <View style={{ height: 3.5, width: `${pct}%`, backgroundColor: colors.accent }} />
        </View>
      </View>
      <View style={{ flex: 1, paddingHorizontal: 14, paddingVertical: 13, justifyContent: 'center' }}>
        <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '800', fontSize: 15.5 }}>{item.title}</Text>
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>{sub}</Text>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.border, marginTop: 11, overflow: 'hidden' }}>
          <View style={{ height: 4, width: `${pct}%`, backgroundColor: colors.accent, borderRadius: 2 }} />
        </View>
      </View>
      <View style={{ justifyContent: 'center', paddingRight: 8 }}>
        <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
      </View>
    </PressableScale>
  );
}

/** Search result row (sketch): poster thumb + meta + Play pill. */
export function SearchResultRow({ item, onPress }: { item: Title; onPress: () => void }) {
  const { colors } = useTheme();
  const meta = [item.isSeries ? 'Series' : 'Movie', item.year, item.genre].filter(Boolean).join('  •  ');
  return (
    <PressableScale onPress={onPress} accessibilityLabel={item.title}
      style={[styles.resultRow, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
      <View style={{ width: 54, height: 78, borderRadius: 10, overflow: 'hidden', backgroundColor: colors.card }}>
        <CachedImage uri={item.cover} widthPx={160} recyclingKey={item.id} style={{ width: '100%', height: '100%' }} />
        <RatingBadge rating={item.rating} style={{ position: 'absolute', top: 4, left: 4 }} />
      </View>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '800', fontSize: 15, lineHeight: 19 }}>{item.title}</Text>
        {meta ? <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>{meta}</Text> : null}
        <View style={[styles.playPill, { backgroundColor: colors.accent }]}>
          <Ionicons name="play" size={12} color={colors.onAccent} />
          <Text style={{ color: colors.onAccent, fontWeight: '800', fontSize: 12 }}>Play</Text>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </PressableScale>
  );
}

export function ProfileAvatarButton({ navigation, size = 40 }: { navigation: any; size?: number }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open profile"
      hitSlop={8}
      onPress={() => navigation.navigate('Profile')}
      style={{
        width: size, height: size, borderRadius: size / 2, backgroundColor: colors.accent,
        alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.border,
      }}>
      <Text style={{ color: colors.onAccent, fontSize: size * 0.42, fontWeight: '900' }}>M</Text>
      <View style={{
        position: 'absolute', right: -1, bottom: -1, width: 11, height: 11, borderRadius: 6,
        backgroundColor: '#22C55E', borderWidth: 2, borderColor: colors.bg,
      }} />
    </Pressable>
  );
}

/** Bell with unread badge -> Notification Center. Lives in the top header
 *  next to the profile avatar on Home and every ScreenHeader tab. */
export function NotificationBellButton({ navigation, size = 40 }: { navigation: any; size?: number }) {
  const { colors } = useTheme();
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(() => {
    unreadNotificationCount().then(setUnread).catch(() => {});
  }, []);
  useEffect(() => onNotificationsChanged(refresh), [refresh]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'}
      hitSlop={8}
      onPress={() => navigation.navigate('NotificationCenter')}
      style={{
        width: size, height: size, borderRadius: size / 2, backgroundColor: colors.card,
        alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border,
      }}>
      <Ionicons name={unread ? 'notifications' : 'notifications-outline'} size={size * 0.55} color={colors.text} />
      {unread > 0 ? (
        <View style={{
          position: 'absolute', top: -3, right: -3, minWidth: 18, height: 18, borderRadius: 9,
          backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center',
          paddingHorizontal: 4, borderWidth: 2, borderColor: colors.bg,
        }}>
          <Text style={{ color: '#fff', fontSize: 10, fontWeight: '900' }}>{unread > 9 ? '9+' : unread}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** MaxMovies brand header (v1.2.1): his icon + MAXMOVIES + tagline up
 *  top on every page, search/bell/avatar right. Professional classic:
 *  navy, hairline divider, precise spacing, vector icons only. */
export function BrandHeader({ navigation, compact, showActions = true, style }: {
  navigation?: any; compact?: boolean; showActions?: boolean; style?: any;
}) {
  const { colors } = useTheme();
  return (
    <View style={[{
      flexDirection: 'row', alignItems: 'center', gap: 9,
      paddingHorizontal: tokens.screenPad, paddingTop: compact ? 0 : 46, paddingBottom: 10,
      borderBottomWidth: 1, borderBottomColor: colors.glassBorder,
    }, style]}>
      <Image source={require('../../assets/icon.png')} accessibilityLabel="MaxMovies"
        style={{ width: 38, height: 38, borderRadius: 10 }} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.accent, fontSize: 20, fontWeight: '900', letterSpacing: 0.3, lineHeight: 23 }}>
          MAX<Text style={{ color: colors.text }}>MOVIES</Text>
        </Text>
        <Text style={{ color: colors.muted, fontSize: 10.5, lineHeight: 13 }}>{'Stream \u2022 Download \u2022 Enjoy'}</Text>
      </View>
      {showActions && navigation ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <PressableScale onPress={() => navigation.navigate('Search')} accessibilityLabel="Search"
            style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
              backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.glassBorder }}>
            <Ionicons name="search" size={19} color={colors.text} />
          </PressableScale>
          <NotificationBellButton navigation={navigation} size={40} />
          <ProfileAvatarButton navigation={navigation} size={40} />
        </View>
      ) : null}
    </View>
  );
}

export function ScreenHeader({ title, subtitle, navigation, right, showBack }: {
  title: string; subtitle?: string; navigation: any; right?: React.ReactNode; showBack?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View>
      <BrandHeader navigation={navigation} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: tokens.screenPad, paddingTop: 8, paddingBottom: 6 }}>
        {showBack ? (
          <PressableScale onPress={() => navigation.goBack()} accessibilityLabel="Back"
            style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
              backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
            <Ionicons name="arrow-back" size={18} color={colors.text} />
          </PressableScale>
        ) : null}
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: colors.text, fontSize: 20, fontWeight: '900', lineHeight: 24 }}>{title}</Text>
          {subtitle ? <Text numberOfLines={1} style={{ color: colors.muted, marginTop: 1, fontSize: 11.5, lineHeight: 14 }}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
    </View>
  );
}
export function SectionHeader({ title, onSeeAll, badge, icon, iconColor }: {
  title: string; onSeeAll?: () => void; badge?: string; icon?: string; iconColor?: string;
}) {
  const { colors } = useTheme();
  return <View style={styles.sectionHeader}>
    {icon ? <Ionicons name={icon as any} size={19} color={iconColor ?? colors.accent} /> : null}
    <Text style={{ color: colors.text, fontSize: 17.5, lineHeight: 21, fontWeight: '900', flexShrink: 1 }} numberOfLines={1}>{title}</Text>
    {badge ? (
      <View style={[styles.badge, { backgroundColor: colors.accentSoft, borderWidth: 1, borderColor: colors.glassBorder }]}>
        <Text style={{ color: colors.accent, fontSize: 10, fontWeight: '800' }}>{badge}</Text>
      </View>
    ) : null}
    <View style={{ flex: 1 }} />
    {onSeeAll ? (
      <PressableScale onPress={onSeeAll} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 1 }}>
        <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13 }}>See All</Text>
        <Ionicons name="arrow-forward" size={14} color={colors.accent} />
      </PressableScale>
    ) : null}
  </View>;
}
const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 40, paddingHorizontal: 24 },
  stateCard: { alignItems: 'center', paddingVertical: 26, paddingHorizontal: 24, borderRadius: 20, borderWidth: 1, alignSelf: 'stretch' },
  btn: { marginTop: 16, paddingHorizontal: 26, paddingVertical: 11, borderRadius: 999 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 999 },
  chip: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 42, paddingHorizontal: 15, paddingVertical: 9, borderRadius: 999, borderWidth: 1, flexShrink: 0 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: 13, marginHorizontal: tokens.screenPad, marginBottom: 11, padding: 11, borderRadius: tokens.radiusCard, borderWidth: 1 },
  playPill: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: 13, paddingVertical: 6, borderRadius: 999, marginTop: 9 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, marginBottom: 11, minHeight: 24 },
});
