import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, Image, ActivityIndicator, StyleSheet, FlatList, Animated } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { useFocusEffect } from '@react-navigation/native';
import { tokens } from '../theme';
import type { ProgressEntry, Title } from '../types';
import { onNotificationsChanged, unreadNotificationCount } from '../storage/notifications';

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
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { colors } = useTheme();
  return <View style={styles.center}>
    <View style={[styles.stateCard, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
      <Ionicons name="cloud-offline-outline" size={44} color={colors.muted} />
      <Text style={{ color: colors.text, marginTop: 10, textAlign: 'center', lineHeight: 20 }}>{message}</Text>
      {onRetry ? <PressableScale onPress={onRetry} style={[styles.btn, { backgroundColor: colors.accent }]}>
        <Text style={{ color: colors.onAccent, fontWeight: '800' }}>Retry</Text></PressableScale> : null}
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
      {onRetry ? (
        <PressableScale onPress={onRetry} hitSlop={8}
          style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.accent }}>
          <Text style={{ color: colors.onAccent, fontWeight: '800', fontSize: 12 }}>Retry</Text>
        </PressableScale>
      ) : null}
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
      {actionLabel && onAction ? <PressableScale onPress={onAction} style={[styles.btn, { backgroundColor: colors.accent }]}>
        <Text style={{ color: colors.onAccent, fontWeight: '800' }}>{actionLabel}</Text></PressableScale> : null}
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

export function Chip({ label, active, onPress, icon }: {
  label: string; active?: boolean; onPress: () => void; icon?: string;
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
      }]}>
      {icon ? <Ionicons name={icon as any} size={14} color={active ? colors.onAccent : colors.accent} /> : null}
      <Text numberOfLines={1} style={{ color: active ? colors.onAccent : colors.text, fontWeight: '700', fontSize: 13, lineHeight: 17, includeFontPadding: false }}>{label}</Text>
    </PressableScale>
  );
}

export function PosterCard({ item, onPress, width = 96 }: { item: Title; onPress: () => void; width?: number }) {
  const { colors } = useTheme();
  const genre = (item.genre || '').replace(/[\[\]"]/g, '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 2).join(' • ');
  const meta = [item.year, genre || (item.isSeries ? 'Series' : 'Movie')].filter(Boolean).join('  •  ');
  return (
    <PressableScale onPress={onPress} style={{ width }} accessibilityLabel={item.title}>
      <View style={{ width, height: width * tokens.posterAspect, borderRadius: tokens.radiusPoster, overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
        {item.cover
          ? <Image source={{ uri: item.cover }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="film-outline" size={30} color={colors.muted} /></View>}
        <RatingBadge rating={item.rating} style={{ position: 'absolute', top: 7, left: 7 }} />
        {item.isSeries ? (
          <View style={[styles.badge, { backgroundColor: colors.badgeBg, position: 'absolute', bottom: 7, left: 7 }]}>
            <Text style={{ color: '#fff', fontSize: 9.5, fontWeight: '800' }}>SERIES</Text>
          </View>
        ) : null}
      </View>
      <Text numberOfLines={1} style={{ color: colors.text, fontSize: 12, fontWeight: '700', marginTop: 6, lineHeight: 15, height: 15 }}>{item.title}</Text>
      <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10.5, lineHeight: 13, height: 13, marginTop: 2 }}>{meta}</Text>
    </PressableScale>
  );
}

/** Section header + horizontal poster rail. */
export function Rail({ title, items, onPressItem, onSeeAll, badge }: {
  title: string; items: Title[]; onPressItem: (t: Title) => void;
  onSeeAll?: () => void; badge?: string;
}) {
  if (!items?.length) return null;
  const { colors } = useTheme();
  return (
    <View style={{ marginHorizontal: 12, marginTop: 12, paddingTop: 2, paddingBottom: 14, borderRadius: 18,
      borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.surface }}>
      <SectionHeader title={title} onSeeAll={onSeeAll} badge={badge} />
      <FlatList horizontal data={items} keyExtractor={(i, idx) => `${i.id}-${idx}`}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 12, gap: 8 }}
        initialNumToRender={5} maxToRenderPerBatch={5} windowSize={5} removeClippedSubviews
        renderItem={({ item }) => <PosterCard item={item} width={90} onPress={() => onPressItem(item)} />} />
    </View>
  );
}

/** Continue Watching card: 16:9 cover, play overlay, progress, time left. */
export function ContinueWatchingCard({ item, onPress, width = 168 }: {
  item: ProgressEntry; onPress: () => void; width?: number;
}) {
  const { colors } = useTheme();
  const pct = item.durationSec ? Math.min(100, (item.positionSec / item.durationSec) * 100) : 0;
  const leftMin = item.durationSec ? Math.max(0, Math.round((item.durationSec - item.positionSec) / 60)) : 0;
  const sub = [item.isSeries ? `S${item.season} E${item.episode}` : '', leftMin ? `${leftMin}m left` : '']
    .filter(Boolean).join('  •  ');
  return (
    <PressableScale onPress={onPress} style={{ width }} accessibilityLabel={`Continue ${item.title}`}>
      <View style={{ width, height: width * 0.56, borderRadius: tokens.radiusPoster, overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
        {item.cover ? <Image source={{ uri: item.cover }} style={{ width: '100%', height: '100%' }} resizeMode="cover" /> : null}
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: colors.badgeBg, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.glassBorder }}>
            <Ionicons name="play" size={19} color="#fff" style={{ marginLeft: 2 }} />
          </View>
        </View>
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: 'rgba(255,255,255,0.25)' }}>
          <View style={{ height: 4, width: `${pct}%`, backgroundColor: colors.accent }} />
        </View>
      </View>
      <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '700', fontSize: 12.5, marginTop: 7 }}>{item.title}</Text>
      {sub ? <Text style={{ color: colors.muted, fontSize: tokens.type.meta, marginTop: 2 }}>{sub}</Text> : null}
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
        {item.cover ? <Image source={{ uri: item.cover }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="film-outline" size={20} color={colors.muted} /></View>}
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

export function ScreenHeader({ title, subtitle, navigation, right }: {
  title: string; subtitle?: string; navigation: any; right?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: tokens.screenPad, paddingTop: 52, paddingBottom: 14 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontSize: tokens.type.screenTitle, fontWeight: '900' }}>{title}</Text>
        {subtitle ? <Text style={{ color: colors.muted, marginTop: 3 }}>{subtitle}</Text> : null}
      </View>
      {right}
      <NotificationBellButton navigation={navigation} />
      <ProfileAvatarButton navigation={navigation} />
    </View>
  );
}
export function SectionHeader({ title, onSeeAll, badge }: { title: string; onSeeAll?: () => void; badge?: string }) {
  const { colors } = useTheme();
  return <View style={styles.sectionHeader}>
    <Text style={{ color: colors.text, fontSize: 16, lineHeight: 20, fontWeight: '900', flexShrink: 1 }} numberOfLines={1}>{title}</Text>
    {badge ? (
      <View style={[styles.badge, { backgroundColor: colors.accentSoft, borderWidth: 1, borderColor: colors.glassBorder }]}>
        <Text style={{ color: colors.accent, fontSize: 10, fontWeight: '800' }}>{badge}</Text>
      </View>
    ) : null}
    <View style={{ flex: 1 }} />
    {onSeeAll ? (
      <PressableScale onPress={onSeeAll} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 1 }}>
        <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13 }}>See all</Text>
        <Ionicons name="chevron-forward" size={14} color={colors.accent} />
      </PressableScale>
    ) : null}
  </View>;
}
const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 40, paddingHorizontal: 24 },
  stateCard: { alignItems: 'center', paddingVertical: 26, paddingHorizontal: 24, borderRadius: 20, borderWidth: 1, alignSelf: 'stretch' },
  btn: { marginTop: 16, paddingHorizontal: 26, paddingVertical: 11, borderRadius: 999 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 999 },
  chip: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 34, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, flexShrink: 0 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: 13, marginHorizontal: tokens.screenPad, marginBottom: 11, padding: 11, borderRadius: tokens.radiusCard, borderWidth: 1 },
  playPill: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: 13, paddingVertical: 6, borderRadius: 999, marginTop: 9 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, marginTop: 12, marginBottom: 10, minHeight: 24 },
});
