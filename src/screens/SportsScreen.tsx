import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, Image, FlatList, RefreshControl,
  ActivityIndicator, Dimensions, StyleSheet, Share,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { sportsService } from '../api/sportsService';
import {
  clipToSource, isPlayableClip, resolveEventSources, resolveMatchSources, sameTeam,
} from '../api/sportsDirect';
import { useTheme } from '../context/ThemeContext';
import {
  ErrorState, EmptyState, SectionHeader, ScreenHeader, Chip,
  PressableScale, Skeleton,
} from '../components/ui';
import { tokens } from '../theme';
import { CachedImage } from '../components/CachedImage';
import type {
  SportsClip, SportsFeedEvent, SportsMatch, SportsMatchGroup, Team,
} from '../types';

// Sports (Day 2): live hero, fixtures grouped by league, highlights +
// replays rails, and a match page that resolves streams invisibly
// (sportsDirect.ts) behind one Watch button. Clean UI only — no server
// names, hosts or resolution mechanics anywhere; when nothing can play
// the state says so honestly and offers Retry.

type StatusFilter = 'all' | 'live' | 'upcoming' | 'finished';

export function fmtMatchTime(ms: number): string {
  if (!ms) return 'TBA';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}
export function fmtKickoff(ms: number): string {
  if (!ms) return 'Kickoff TBA';
  return new Date(ms).toLocaleString([], {
    weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  });
}
function countdownLabel(ms: number, now: number): string {
  const diff = ms - now;
  if (!ms || diff <= 0) return '';
  const mins = Math.round(diff / 60_000);
  if (mins < 60) return `in ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `in ${hours}h ${mins % 60 ? `${mins % 60}m` : ''}`.trim();
  const days = Math.floor(hours / 24);
  return `in ${days}d ${hours % 24 ? `${hours % 24}h` : ''}`.trim();
}
export function fmtDuration(sec: number): string {
  if (!sec || sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}
function dayLabel(offset: number): string {
  if (offset === 0) return 'Today';
  if (offset === 1) return 'Tomorrow';
  if (offset === -1) return 'Yesterday';
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + offset);
  return day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
export function scoreOf(team?: Team): string {
  return team?.score !== undefined && team.score !== '' ? String(team.score) : '0';
}
function matchTitle(m: SportsMatch): string {
  return `${m.team1?.name || 'Home'} vs ${m.team2?.name || 'Away'}`;
}

export function TeamAvatar({ name, avatar, size = 24 }: { name?: string; avatar?: string; size?: number }) {
  const { colors } = useTheme();
  if (avatar) {
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#fff',
        borderWidth: 1, borderColor: colors.glassBorder, overflow: 'hidden', padding: Math.max(2, size * 0.08) }}>
        <CachedImage uri={avatar} widthPx={Math.round(size * 3)} contentFit="contain"
          style={{ width: '100%', height: '100%', borderRadius: size / 2 }} />
      </View>
    );
  }
  const initials = (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2)
    .map((w) => w[0]?.toUpperCase()).join('') || '?';
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2, backgroundColor: colors.accentSoft,
      alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.glassBorder,
    }}>
      <Text style={{ color: colors.accent, fontWeight: '900', fontSize: size * 0.36 }}>{initials}</Text>
    </View>
  );
}

export function LivePill() {
  const { colors } = useTheme();
  return (
    <View style={{ backgroundColor: colors.live, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 }}>
      <Text style={{ color: '#fff', fontSize: 10, fontWeight: '900', letterSpacing: 0.6 }}>● LIVE</Text>
    </View>
  );
}

export function openClip(navigation: any, clip: SportsClip) {
  if (!isPlayableClip(clip)) return;
  navigation.navigate('SportsClip', { clip });
}

export function ClipRail({ title, clips, navigation, onSeeAll }: {
  title: string; clips: SportsClip[]; navigation: any; onSeeAll?: () => void;
}) {
  const { colors } = useTheme();
  const playable = clips.filter(isPlayableClip);
  if (!playable.length) return null;
  return (
    <View>
      <SectionHeader title={title} badge={`${playable.length} clips`} onSeeAll={onSeeAll} />
      <FlatList
        horizontal
        data={playable}
        keyExtractor={(c, i) => `${c.id || c.url}-${i}`}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: tokens.railGap }}
        renderItem={({ item }) => (
          <PressableScale
            style={{ width: 224 }}
            accessibilityLabel={item.title || title}
            onPress={() => openClip(navigation, item)}>
            <View style={{
              width: 224, height: 126, borderRadius: tokens.radiusPoster, overflow: 'hidden',
              backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder,
            }}>
              <CachedImage uri={item.cover} widthPx={520} recyclingKey={item.id} style={{ width: '100%', height: '100%' }} />
              <View style={[StyleSheet.absoluteFill, {
                alignItems: 'center', justifyContent: 'center',
              }]}>
                <View style={{
                  width: 46, height: 46, borderRadius: 23, backgroundColor: colors.badgeBg,
                  alignItems: 'center', justifyContent: 'center',
                  borderWidth: 1, borderColor: colors.glassBorder,
                }}>
                  <Ionicons name="play" size={21} color="#fff" style={{ marginLeft: 2 }} />
                </View>
              </View>
              {item.durationSec ? (
                <View style={{
                  position: 'absolute', right: 8, bottom: 8, paddingHorizontal: 7, paddingVertical: 3,
                  borderRadius: 7, backgroundColor: colors.badgeBg,
                }}>
                  <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>
                    {fmtDuration(item.durationSec)}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text numberOfLines={2} style={{
              color: colors.text, fontWeight: '700', fontSize: 13, lineHeight: 17, marginTop: 7,
            }}>{item.title || title}</Text>
            {item.source ? (
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: tokens.type.meta, marginTop: 2 }}>
                {item.source}
              </Text>
            ) : null}
          </PressableScale>
        )}
      />
    </View>
  );
}

export function MatchRow({ match, navigation }: { match: SportsMatch; navigation: any }) {
  const { colors } = useTheme();
  const status = match.live ? '● LIVE' : match.ended ? 'FT' : fmtMatchTime(match.startTime);
  const sub = match.live ? 'NOW'
    : match.ended
      ? new Date(match.startTime).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase()
      : (match.round || 'UPCOMING').toUpperCase();
  return (
    <PressableScale
      accessibilityLabel={matchTitle(match)}
      onPress={() => navigation.navigate('SportsMatch', { match })}
      style={{
        marginHorizontal: tokens.screenPad, marginBottom: 10, padding: 13,
        borderRadius: tokens.radiusCard, flexDirection: 'row', alignItems: 'center',
        backgroundColor: colors.glass,
        borderWidth: 1, borderColor: match.live ? colors.live : colors.glassBorder,
      }}>
      <View style={{ width: 56, alignItems: 'center' }}>
        <Text style={{
          color: match.live ? colors.live : colors.text, fontSize: 12.5, fontWeight: '900',
        }}>{status}</Text>
        <Text numberOfLines={1} style={{
          color: colors.muted, fontSize: 8.5, fontWeight: '800', letterSpacing: 0.5, marginTop: 3,
        }}>{sub}</Text>
      </View>
      <View style={{ width: 1, alignSelf: 'stretch', backgroundColor: colors.border, marginHorizontal: 11 }} />
      <View style={{ flex: 1 }}>
        {[match.team1, match.team2].map((team, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: i ? 8 : 0 }}>
            <TeamAvatar name={team?.name} avatar={team?.avatar} size={30} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={{ color: colors.text, fontSize: 13.5, fontWeight: '700', lineHeight: 17 }}>
                {team?.name || (i === 0 ? 'Home' : 'Away')}
              </Text>
              {team?.abbreviation ? <Text style={{ color: colors.muted, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 }}>{team.abbreviation}</Text> : null}
            </View>
            <Text style={{ color: colors.text, fontSize: 13.5, fontWeight: '900' }}>
              {match.live || match.ended ? scoreOf(team) : '–'}
            </Text>
          </View>
        ))}
      </View>
      <Ionicons
        name={match.live || match.hasLiveVideo ? 'play-circle' : 'chevron-forward'}
        size={match.live || match.hasLiveVideo ? 26 : 19}
        color={match.live ? colors.live : colors.muted}
        style={{ marginLeft: 8 }}
      />
    </PressableScale>
  );
}

function HeroCard({ match, now, width, navigation }: {
  match: SportsMatch; now: number; width: number; navigation: any;
}) {
  const { colors } = useTheme();
  const countdown = countdownLabel(match.startTime, now);
  return (
    <PressableScale
      accessibilityLabel={matchTitle(match)}
      onPress={() => navigation.navigate('SportsMatch', { match })}
      style={{
        width, padding: 18, borderRadius: 22, backgroundColor: colors.glass,
        borderWidth: 1, borderColor: match.live ? colors.live : colors.glassBorder,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {match.live ? <LivePill /> : (
          <View style={{
            backgroundColor: colors.accentSoft, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999,
            borderWidth: 1, borderColor: colors.glassBorder,
          }}>
            <Text style={{ color: colors.accent, fontSize: 10, fontWeight: '900', letterSpacing: 0.6 }}>
              UPCOMING
            </Text>
          </View>
        )}
        <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 12, fontWeight: '700', flex: 1, lineHeight: 16 }}>
          {[match.league, match.round].filter(Boolean).join(' • ')}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 16, gap: 8 }}>
        {[match.team1, match.team2].map((team, i) => (
          <React.Fragment key={i}>
            {i === 1 ? (
              <View style={{ alignItems: 'center', minWidth: 82 }}>
                <Text style={{ color: colors.text, fontSize: 30, fontWeight: '900' }}>
                  {match.live || match.ended
                    ? `${scoreOf(match.team1)} : ${scoreOf(match.team2)}`
                    : fmtMatchTime(match.startTime)}
                </Text>
                <Text style={{ color: match.live ? colors.live : colors.muted, fontSize: 11, fontWeight: '800', marginTop: 3 }}>
                  {match.live ? 'LIVE NOW' : [fmtKickoff(match.startTime), countdown].filter(Boolean).join(' • ')}
                </Text>
              </View>
            ) : null}
            <View style={{ flex: 1, alignItems: 'center' }}>
              <TeamAvatar name={team?.name} avatar={team?.avatar} size={64} />
              <Text numberOfLines={3} style={{
                color: colors.text, fontSize: 14, fontWeight: '800', textAlign: 'center', marginTop: 8, lineHeight: 18, minHeight: 36,
              }}>{team?.name || (i === 0 ? 'Home' : 'Away')}</Text>
              {team?.abbreviation ? <Text style={{ color: colors.muted, fontSize: 10.5, fontWeight: '900', letterSpacing: 0.8 }}>{team.abbreviation}</Text> : null}
            </View>
          </React.Fragment>
        ))}
      </View>
      <View style={{
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
        backgroundColor: match.live ? colors.live : colors.accent,
        borderRadius: 999, paddingVertical: 12, marginTop: 16,
      }}>
        <Ionicons name="play" size={17} color="#fff" />
        <Text style={{ color: '#fff', fontWeight: '900', fontSize: 14 }}>
          {match.live ? 'Watch Live' : 'View Match'}
        </Text>
      </View>
    </PressableScale>
  );
}

function groupByLeague(matches: SportsMatch[]): SportsMatchGroup[] {
  const groups = new Map<string, SportsMatchGroup>();
  for (const m of matches) {
    const league = m.league || 'Football';
    const group = groups.get(league) ?? { league, leagueId: m.leagueId || '', matches: [] };
    group.matches.push(m);
    groups.set(league, group);
  }
  return [...groups.values()];
}

export function SportsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [dayOffset, setDayOffset] = useState(0);
  const [filter, setFilter] = useState<StatusFilter>('all');
  // League filter: the sports API is football-only (sports.leagues lists
  // 11 football competitions; no cricket/basketball/tennis data), so chips
  // are the leagues actually present that day. Stream-feed events carry a
  // free-text category, which may include other sports on Max's phone —
  // category chips appear only when >1 category is present.
  const [leagueFilter, setLeagueFilter] = useState('All');
  const [eventCategory, setEventCategory] = useState('All');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const homeQ = useQuery({
    queryKey: ['sportsHome'],
    queryFn: sportsService.home,
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  const dayRange = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() + dayOffset);
    return { startTime: start.getTime(), endTime: start.getTime() + 86_400_000 };
  }, [dayOffset]);
  const dayQ = useQuery({
    queryKey: ['sportsDay', dayRange.startTime],
    queryFn: () => sportsService.dayMatches(dayRange.startTime, dayRange.endTime),
    staleTime: 60_000,
    refetchInterval: dayOffset === 0 ? 60_000 : false,
  });

  const home = homeQ.data;
  const dayGroups = dayQ.data ?? [];
  // Hero pool: today's fixtures merged with the home list (day copy wins
  // on duplicates — it is the fresher score/status source).
  const todayMatches = useMemo(() => {
    const byId = new Map<string, SportsMatch>();
    for (const m of home?.matches ?? []) byId.set(m.id, m);
    if (dayOffset === 0) for (const g of dayGroups) for (const m of g.matches) byId.set(m.id, m);
    return [...byId.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home, dayQ.data, dayOffset]);

  const liveMatches = todayMatches.filter((m) => m.live)
    .sort((a, b) => a.startTime - b.startTime);
  const nextMatch = todayMatches
    .filter((m) => !m.live && !m.ended && m.startTime > now)
    .sort((a, b) => a.startTime - b.startTime)[0];
  const heroMatches = liveMatches.length ? liveMatches : nextMatch ? [nextMatch] : [];

  const fixtureGroups = dayGroups.length
    ? dayGroups
    : dayOffset === 0 ? groupByLeague(home?.matches ?? []) : [];
  const fixtureMatches = fixtureGroups.flatMap((g) => g.matches);
  const counts = {
    all: fixtureMatches.length,
    live: fixtureMatches.filter((m) => m.live).length,
    upcoming: fixtureMatches.filter((m) => !m.live && !m.ended).length,
    finished: fixtureMatches.filter((m) => m.ended).length,
  };
  const leagueNames = ['All', ...new Set(fixtureGroups.map((g) => g.league || 'Football'))];
  useEffect(() => {
    if (leagueFilter !== 'All' && fixtureGroups.length
      && !fixtureGroups.some((g) => (g.league || 'Football') === leagueFilter)) {
      setLeagueFilter('All');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayOffset, dayQ.data]);
  const visibleGroups = fixtureGroups
    .filter((g) => leagueFilter === 'All' || (g.league || 'Football') === leagueFilter)
    .map((g) => ({
      ...g,
      matches: g.matches.filter((m) => filter === 'all'
        || (filter === 'live' && m.live)
        || (filter === 'upcoming' && !m.live && !m.ended)
        || (filter === 'finished' && m.ended)),
    }))
    .filter((g) => g.matches.length > 0);

  // Stream-feed events that are not already shown as a fixture above.
  const streamEvents = (home?.events ?? [])
    .filter((e) => e.links && !e.ended && (e.live || !e.startMs || e.startMs > now - 3_600_000))
    .filter((e) => !todayMatches.some((m) =>
      (sameTeam(e.teamA, m.team1?.name ?? '') && sameTeam(e.teamB, m.team2?.name ?? ''))
      || (sameTeam(e.teamA, m.team2?.name ?? '') && sameTeam(e.teamB, m.team1?.name ?? ''))))
    .sort((a, b) => Number(b.live) - Number(a.live) || (a.startMs || 0) - (b.startMs || 0));
  const eventCategories = ['All', ...new Set(streamEvents.map((e) => e.category).filter(Boolean))];
  const visibleEvents = streamEvents
    .filter((e) => eventCategory === 'All' || e.category === eventCategory)
    .slice(0, 8);

  const heroWidth = Dimensions.get('window').width - tokens.screenPad * 2;
  const refreshing = homeQ.isRefetching || dayQ.isRefetching;
  const refresh = () => { homeQ.refetch(); dayQ.refetch(); };

  if (homeQ.isLoading && dayQ.isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title="Sports" subtitle="Matches, highlights & replays" navigation={navigation} />
        <View style={{ paddingHorizontal: tokens.screenPad, gap: 14 }}>
          <Skeleton width="100%" height={210} radius={22} />
          <Skeleton width="45%" height={20} radius={6} />
          <Skeleton width="100%" height={86} radius={tokens.radiusCard} />
          <Skeleton width="100%" height={86} radius={tokens.radiusCard} />
          <Skeleton width="100%" height={86} radius={tokens.radiusCard} />
        </View>
      </View>
    );
  }
  if (homeQ.isError && dayQ.isError && !home && !dayGroups.length) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title="Sports" subtitle="Matches, highlights & replays" navigation={navigation} />
        <ErrorState message="Sports is unavailable right now. Check your connection and try again."
          onRetry={refresh} />
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}>
      <ScreenHeader title="Sports" subtitle="Matches, highlights & replays" navigation={navigation} />

      {(homeQ.isError || dayQ.isError) ? (
        <Pressable onPress={refresh} style={{ paddingHorizontal: tokens.screenPad, paddingBottom: 4 }}>
          <Text style={{ color: colors.muted, fontSize: 12.5 }}>
            Some sports data couldn't refresh. Tap to retry.
          </Text>
        </Pressable>
      ) : null}

      {heroMatches.length ? (
        <View>
          <SectionHeader
            title={liveMatches.length ? 'Live Now' : 'Next Match'}
            badge={liveMatches.length > 1 ? `${liveMatches.length} LIVE` : undefined}
          />
          {heroMatches.length === 1 ? (
            <View style={{ paddingHorizontal: tokens.screenPad }}>
              <HeroCard match={heroMatches[0]} now={now} width={heroWidth} navigation={navigation} />
            </View>
          ) : (
            <FlatList
              horizontal
              data={heroMatches}
              keyExtractor={(m) => m.id}
              showsHorizontalScrollIndicator={false}
              snapToInterval={heroWidth + tokens.railGap}
              decelerationRate="fast"
              contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: tokens.railGap }}
              renderItem={({ item }) => (
                <HeroCard match={item} now={now} width={heroWidth} navigation={navigation} />
              )}
            />
          )}
        </View>
      ) : null}

      <SectionHeader title="Fixtures" badge={dayLabel(dayOffset)} />
      <View style={{
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14,
        paddingHorizontal: tokens.screenPad,
      }}>
        <Pressable
          hitSlop={10} disabled={dayOffset <= -7}
          accessibilityLabel="Previous day"
          onPress={() => setDayOffset((v) => Math.max(-7, v - 1))}
          style={{
            width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
            backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder,
            opacity: dayOffset <= -7 ? 0.35 : 1,
          }}>
          <Ionicons name="chevron-back" size={19} color={colors.text} />
        </Pressable>
        <Pressable
          onPress={() => setDayOffset(0)}
          style={{
            flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 16, paddingVertical: 9,
            borderRadius: 999, backgroundColor: colors.accent,
          }}>
          <Ionicons name="calendar-outline" size={15} color={colors.onAccent} />
          <Text style={{ color: colors.onAccent, fontSize: 12.5, fontWeight: '900' }}>
            {dayLabel(dayOffset)}
          </Text>
        </Pressable>
        <Pressable
          hitSlop={10} disabled={dayOffset >= 7}
          accessibilityLabel="Next day"
          onPress={() => setDayOffset((v) => Math.min(7, v + 1))}
          style={{
            width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
            backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder,
            opacity: dayOffset >= 7 ? 0.35 : 1,
          }}>
          <Ionicons name="chevron-forward" size={19} color={colors.text} />
        </Pressable>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingHorizontal: tokens.screenPad, paddingTop: 14, paddingBottom: 4 }}>
        {([
          ['all', `All (${counts.all})`],
          ['live', `Live (${counts.live})`],
          ['upcoming', `Upcoming (${counts.upcoming})`],
          ['finished', `Finished (${counts.finished})`],
        ] as [StatusFilter, string][]).map(([key, label]) => (
          <Chip key={key} label={label} active={filter === key} onPress={() => setFilter(key)} />
        ))}
      </ScrollView>
      {leagueNames.length > 2 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingHorizontal: tokens.screenPad, paddingTop: 8, paddingBottom: 4 }}>
          {leagueNames.map((name) => (
            <Chip key={name} label={name === 'All' ? 'All leagues' : name}
              active={leagueFilter === name} onPress={() => setLeagueFilter(name)} />
          ))}
        </ScrollView>
      ) : null}

      {dayQ.isLoading && !fixtureGroups.length ? (
        <View style={{ paddingHorizontal: tokens.screenPad, gap: 10, marginTop: 12 }}>
          <Skeleton width="100%" height={86} radius={tokens.radiusCard} />
          <Skeleton width="100%" height={86} radius={tokens.radiusCard} />
        </View>
      ) : visibleGroups.length ? visibleGroups.map((group) => (
        <View key={`${group.league}-${group.leagueId}`}>
          <SectionHeader title={group.league || 'Football'} badge={`${group.matches.length}`} />
          {group.matches.map((m) => <MatchRow key={m.id} match={m} navigation={navigation} />)}
        </View>
      )) : (
        <EmptyState
          icon="football-outline"
          message={filter === 'live'
            ? `No live matches ${dayOffset === 0 ? 'right now' : `on ${dayLabel(dayOffset)}`}. Check Upcoming for kickoff times.`
            : `No ${filter === 'all' ? '' : `${filter} `}matches ${dayOffset === 0 ? 'today' : `on ${dayLabel(dayOffset)}`}. Try another day.`}
        />
      )}

      {streamEvents.length ? (
        <View>
          <SectionHeader title={streamEvents.some((e) => e.live) ? 'Live Streams' : 'Stream Events'} />
          {eventCategories.length > 2 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingHorizontal: tokens.screenPad, paddingBottom: 10 }}>
              {eventCategories.map((name) => (
                <Chip key={name} label={name} active={eventCategory === name}
                  onPress={() => setEventCategory(name)} />
              ))}
            </ScrollView>
          ) : null}
          {visibleEvents.map((event) => (
            <PressableScale
              key={event.id}
              accessibilityLabel={event.teamA && event.teamB
                ? `${event.teamA} vs ${event.teamB}` : event.name || event.category}
              onPress={() => navigation.navigate('SportsMatch', { event })}
              style={{
                marginHorizontal: tokens.screenPad, marginBottom: 10, padding: 14,
                borderRadius: tokens.radiusCard, flexDirection: 'row', alignItems: 'center', gap: 12,
                backgroundColor: colors.glass, borderWidth: 1,
                borderColor: event.live ? colors.live : colors.glassBorder,
              }}>
              {event.logo || event.teamAFlag ? (
                <CachedImage uri={event.logo || event.teamAFlag} widthPx={140} contentFit="contain"
                  style={{ width: 46, height: 46, borderRadius: 14, borderWidth: 1, borderColor: colors.glassBorder }} />
              ) : (
                <View style={{
                  width: 46, height: 46, borderRadius: 14, backgroundColor: colors.accentSoft,
                  alignItems: 'center', justifyContent: 'center',
                  borderWidth: 1, borderColor: colors.glassBorder,
                }}>
                  <Ionicons name="football" size={21} color={colors.accent} />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text numberOfLines={3} style={{ color: colors.text, fontWeight: '800', fontSize: 14, lineHeight: 18 }}>
                  {event.teamA && event.teamB
                    ? `${event.teamA} vs ${event.teamB}`
                    : event.name || event.category || 'Sports event'}
                </Text>
                <Text style={{
                  color: event.live ? colors.live : colors.muted,
                  fontSize: 11.5, fontWeight: '700', marginTop: 3,
                }}>
                  {event.live ? '● LIVE NOW'
                    : event.startMs ? fmtKickoff(event.startMs)
                      : [event.date, event.time].filter(Boolean).join(' • ') || 'Upcoming'}
                  {event.category ? `  •  ${event.category}` : ''}
                </Text>
              </View>
              <Ionicons name="play-circle" size={27} color={event.live ? colors.live : colors.accent} />
            </PressableScale>
          ))}
        </View>
      ) : null}

      <ClipRail title="Highlights" clips={home?.highlights ?? []} navigation={navigation} />
      <ClipRail title="Replays" clips={home?.replays ?? []} navigation={navigation} />

      {!heroMatches.length && !fixtureMatches.length && !streamEvents.length
        && !(home?.highlights?.length) && !(home?.replays?.length) ? (
          <EmptyState icon="football-outline"
            message="No matches, highlights or replays returned right now. Pull down to refresh." />
        ) : null}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// Match detail: score/kickoff hero + one Watch button. Stream resolution
// (feed event via sports.channels, embedded channels, playPath — see
// sportsDirect) runs invisibly; the only states are Loading…, Watch
// Live, or an honest no-stream message with Retry.
// ---------------------------------------------------------------------------
export function SportsMatchScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const passedMatch: SportsMatch | undefined = route?.params?.match;
  const event: SportsFeedEvent | undefined = route?.params?.event;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const detailQ = useQuery({
    queryKey: ['sportsMatchDetail', passedMatch?.id],
    queryFn: () => sportsService.matchDetail(passedMatch!.id),
    enabled: !!passedMatch?.id,
    staleTime: 30_000,
    refetchInterval: passedMatch?.live ? 60_000 : false,
  });
  const match = detailQ.data ?? passedMatch;

  const homeQ = useQuery({
    queryKey: ['sportsHome'],
    queryFn: sportsService.home,
    staleTime: 60_000,
  });
  const dayRange = useMemo(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    return { startTime: start.getTime(), endTime: start.getTime() + 86_400_000 };
  }, []);
  const dayQ = useQuery({
    queryKey: ['sportsDay', dayRange.startTime],
    queryFn: () => sportsService.dayMatches(dayRange.startTime, dayRange.endTime),
    enabled: !!passedMatch?.league,
    staleTime: 60_000,
  });
  const eventsQ = useQuery({
    queryKey: ['sportsEvents'],
    queryFn: sportsService.events,
    enabled: !!passedMatch && !passedMatch.ended,
    staleTime: 60_000,
    refetchInterval: passedMatch?.live ? 60_000 : false,
  });
  const feedEvents = eventsQ.data?.length ? eventsQ.data : homeQ.data?.events ?? [];

  const ended = event ? event.ended : !!match?.ended;
  const live = event ? event.live : !!match?.live;
  const sourcesQ = useQuery({
    queryKey: [
      'sportsSources',
      event?.id ?? match?.id,
      live,
      match?.playPath ?? '',
      match?.channels?.length ?? 0,
      feedEvents.length,
    ],
    queryFn: () => (event
      ? resolveEventSources(event)
      : resolveMatchSources(match!, feedEvents)),
    enabled: !ended && (!!event || !!match),
    staleTime: 0,
    gcTime: 5 * 60_000,
    retry: 0,
  });
  const sources = sourcesQ.data ?? [];
  const resolving = !ended && (sourcesQ.isLoading || (sourcesQ.isFetching && !sources.length));

  const title = event
    ? (event.teamA && event.teamB ? `${event.teamA} vs ${event.teamB}` : event.name || 'Sports event')
    : match ? matchTitle(match) : 'Match';
  const headerTitle = event?.category || match?.league || 'Match';
  const kickoffMs = event ? event.startMs : match?.startTime ?? 0;
  const countdown = countdownLabel(kickoffMs, now);

  const retry = () => {
    detailQ.refetch();
    eventsQ.refetch();
    sourcesQ.refetch();
  };
  const watch = () => {
    if (!sources.length) return;
    navigation.navigate('Player', {
      title,
      cover: match?.team1?.avatar || event?.logo || undefined,
      directSources: sources,
      live: true,
    });
  };

  const sides = event
    ? [
      { name: event.teamA || event.name || 'Home', avatar: event.teamAFlag || event.logo, score: '', abbr: '' },
      { name: event.teamB || '', avatar: event.teamBFlag, score: '', abbr: '' },
    ]
    : [
      { name: match?.team1?.name || 'Home', avatar: match?.team1?.avatar, score: scoreOf(match?.team1), abbr: match?.team1?.abbreviation ?? '' },
      { name: match?.team2?.name || 'Away', avatar: match?.team2?.avatar, score: scoreOf(match?.team2), abbr: match?.team2?.abbreviation ?? '' },
    ];
  const backdrop = match?.highlights?.[0]?.cover || match?.replays?.[0]?.cover || event?.logo || '';
  // Fill the page with real backend data (Sports v2 sketch): same-league
  // fixtures from dayMatches + home, and clips matched by matchId when the
  // match payload itself carries none. No invented stats/lineups.
  const sameLeague = useMemo(() => {
    if (!match?.league) return [] as SportsMatch[];
    const byId = new Map<string, SportsMatch>();
    for (const g of dayQ.data ?? []) if (g.league === match.league) for (const m of g.matches) byId.set(m.id, m);
    for (const m of homeQ.data?.matches ?? []) if (m.league === match.league) byId.set(m.id, m);
    return [...byId.values()].filter((m) => m.id !== match.id)
      .sort((a, b) => Number(b.live) - Number(a.live) || a.startTime - b.startTime).slice(0, 5);
  }, [dayQ.data, homeQ.data, match?.league, match?.id]);
  const mergeClips = (own: SportsClip[] | undefined, pool: SportsClip[] | undefined) => {
    const byKey = new Map<string, SportsClip>();
    for (const c of own ?? []) byKey.set(c.id || c.url, c);
    for (const c of pool ?? []) if (match && c.matchId === match.id) byKey.set(c.id || c.url, c);
    return [...byKey.values()];
  };
  const highlightClips = mergeClips(match?.highlights, homeQ.data?.highlights);
  const replayClips = mergeClips(match?.replays, homeQ.data?.replays);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingBottom: 32 }}
      refreshControl={(
        <RefreshControl
          refreshing={detailQ.isRefetching || sourcesQ.isRefetching}
          onRefresh={retry}
          tintColor={colors.accent}
        />
      )}>
      {/* Mockup layout (Max, 2026-12-18): brand top bar, stadium backdrop
          player with LIVE badge, score card, Match Overview. */}
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingHorizontal: tokens.screenPad, paddingTop: 46, paddingBottom: 12,
      }}>
        <Pressable
          hitSlop={10} accessibilityLabel="Go back" onPress={() => navigation.goBack()}
          style={{
            width: 42, height: 42, borderRadius: 21, backgroundColor: colors.card,
            alignItems: 'center', justifyContent: 'center',
            borderWidth: 1, borderColor: colors.glassBorder,
          }}>
          <Ionicons name="arrow-back" size={20} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Image source={require('../../assets/icon.png')} accessibilityLabel="MaxMovies"
            style={{ width: 30, height: 30, borderRadius: 8 }} />
          <Text style={{ color: colors.accent, fontSize: 19, fontWeight: '900', letterSpacing: 0.3 }}>
            MAX<Text style={{ color: colors.text }}>MOVIES</Text>
          </Text>
        </View>
        <Pressable
          hitSlop={10} accessibilityLabel="Share match"
          onPress={() => Share.share({ message: `${title} — watch on MaxMovies` }).catch(() => {})}
          style={{
            width: 42, height: 42, borderRadius: 21, backgroundColor: colors.card,
            alignItems: 'center', justifyContent: 'center',
            borderWidth: 1, borderColor: colors.glassBorder,
          }}>
          <Ionicons name="share-social-outline" size={19} color={colors.text} />
        </Pressable>
      </View>

      {/* Live player entry — ONLY when a real stream exists (Max
          2026-12-19: no demo/placeholder player, no fake timeline for
          upcoming or no-stream matches). Upcoming shows countdown/info. */}
      {sources.length ? (
      <View style={{ height: 248, backgroundColor: '#06142E', overflow: 'hidden' }}>
        {backdrop ? (
          <CachedImage uri={backdrop} widthPx={1000} priority="high"
            style={{ width: '100%', height: '100%' }} />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="football-outline" size={120} color="rgba(70,140,255,0.25)" />
          </View>
        )}
        {live ? (
          <View style={{ position: 'absolute', top: 14, right: 14 }}>
            <LivePill />
          </View>
        ) : null}
        <Pressable
          accessibilityLabel={live ? 'Watch live' : 'Watch match'}
          onPress={watch}
          style={{
            position: 'absolute', alignSelf: 'center', top: 74,
            width: 84, height: 84, borderRadius: 42,
            backgroundColor: 'rgba(2,8,23,0.55)',
            borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.75)',
            alignItems: 'center', justifyContent: 'center',
          }}>
          <Ionicons name="play" size={38} color="#fff" style={{ marginLeft: 5 }} />
        </Pressable>
        <View style={{
          position: 'absolute', left: 14, right: 14, bottom: 12,
          flexDirection: 'row', alignItems: 'center', gap: 10,
        }}>
          <Text style={{ color: '#fff', fontSize: 12.5, fontWeight: '800',
            textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 4 }}>
            {live && kickoffMs ? fmtDuration(Math.max(0, (now - kickoffMs) / 1000)) : 'LIVE'}
          </Text>
          <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.35)' }}>
            <View style={{ width: '38%', height: 4, borderRadius: 2, backgroundColor: colors.accent }} />
          </View>
          <Text style={{ color: '#fff', fontSize: 12.5, fontWeight: '800',
            textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 4 }}>
            {live ? 'LIVE' : 'WATCH'}
          </Text>
          <Pressable hitSlop={10} accessibilityLabel="Watch fullscreen" onPress={watch}>
            <Ionicons name="expand" size={20} color="#fff" />
          </Pressable>
        </View>
      </View>
      ) : !ended && !live ? (
      <View style={{
        marginHorizontal: tokens.screenPad, padding: 20, borderRadius: 24,
        backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder,
        alignItems: 'center',
      }}>
        <Ionicons name="time-outline" size={36} color={colors.accent} />
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: '900', marginTop: 10 }}>
          Kickoff {kickoffMs ? fmtKickoff(kickoffMs) : 'TBA'}
        </Text>
        {countdown ? (
          <Text style={{ color: colors.accent, fontSize: 15, fontWeight: '900', marginTop: 5 }}>
            Starts {countdown}
          </Text>
        ) : null}
        <Text style={{ color: colors.muted, textAlign: 'center', lineHeight: 19, marginTop: 8 }}>
          {resolving
            ? 'Checking for a stream…'
            : 'No stream yet — streams usually appear closer to kick-off. Pull down to check again.'}
        </Text>
        {!resolving ? (
          <PressableScale onPress={retry} style={{
            marginTop: 14, paddingHorizontal: 26, paddingVertical: 11,
            borderRadius: 999, backgroundColor: colors.accent,
          }}>
            <Text style={{ color: colors.onAccent, fontWeight: '800' }}>Check again</Text>
          </PressableScale>
        ) : (
          <ActivityIndicator color={colors.accent} style={{ marginTop: 14 }} />
        )}
      </View>
      ) : null}

      {/* Score card */}
      <View style={{
        marginHorizontal: 6, marginTop: 10, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 18,
        borderRadius: 24, backgroundColor: colors.card, borderWidth: 1,
        borderColor: colors.glassBorder,
        shadowColor: colors.accent, shadowOpacity: 0.35, shadowRadius: 16,
        shadowOffset: { width: 0, height: 4 }, elevation: 8,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Ionicons name="trophy-outline" size={18} color={colors.text} />
          <Text numberOfLines={2} style={{
            color: colors.text, fontSize: 16.5, fontWeight: '800', textAlign: 'center', flexShrink: 1,
          }}>{headerTitle}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 18 }}>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <TeamAvatar name={sides[0].name} avatar={sides[0].avatar} size={86} />
            <Text numberOfLines={3} style={{
              color: colors.text, fontSize: 15.5, fontWeight: '800',
              textAlign: 'center', marginTop: 10, lineHeight: 20, minHeight: 40,
            }}>{sides[0].name}</Text>
          </View>
          <View style={{ width: 1, alignSelf: 'stretch', backgroundColor: colors.border, marginHorizontal: 6 }} />
          <View style={{ alignItems: 'center', minWidth: 104, paddingTop: 2 }}>
            <View style={{
              backgroundColor: live ? colors.accent : colors.accentSoft,
              paddingHorizontal: 12, paddingVertical: 3, borderRadius: 7,
            }}>
              <Text style={{
                color: live ? '#fff' : colors.accent, fontSize: 11, fontWeight: '900', letterSpacing: 0.8,
              }}>{live ? 'LIVE' : ended ? 'FULL TIME' : 'UPCOMING'}</Text>
            </View>
            <Text style={{ color: colors.text, fontSize: 42, fontWeight: '900', marginTop: 6 }}>
              {event ? 'vs'
                : live || ended ? `${sides[0].score} : ${sides[1].score}`
                  : fmtMatchTime(kickoffMs)}
            </Text>
            <View style={{
              flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8,
              borderWidth: 1, borderColor: colors.accent, borderRadius: 9,
              paddingHorizontal: 10, paddingVertical: 4,
            }}>
              <Ionicons name="time-outline" size={14} color={colors.accent} />
              <Text style={{ color: colors.accent, fontSize: 13, fontWeight: '900' }}>
                {live && kickoffMs
                  ? fmtDuration(Math.max(0, (now - kickoffMs) / 1000))
                  : kickoffMs ? fmtMatchTime(kickoffMs) : 'TBA'}
              </Text>
            </View>
          </View>
          <View style={{ width: 1, alignSelf: 'stretch', backgroundColor: colors.border, marginHorizontal: 6 }} />
          <View style={{ flex: 1, alignItems: 'center' }}>
            <TeamAvatar name={sides[1].name} avatar={sides[1].avatar} size={86} />
            <Text numberOfLines={3} style={{
              color: colors.text, fontSize: 15.5, fontWeight: '800',
              textAlign: 'center', marginTop: 10, lineHeight: 20, minHeight: 40,
            }}>{sides[1].name}</Text>
          </View>
        </View>
        {(match?.round || match?.season || event?.category) ? (
          <View style={{
            flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 14,
          }}>
            <Ionicons name="people-outline" size={16} color={colors.muted} />
            <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 13, fontWeight: '700', textAlign: 'center' }}>
              {[match?.round, match?.season].filter(Boolean).join('  •  ') || event?.category}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Match Overview */}
      <View style={{ paddingHorizontal: tokens.screenPad, marginTop: 22 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
          <View style={{ width: 4, height: 22, borderRadius: 2, backgroundColor: colors.accent }} />
          <Text style={{ color: colors.text, fontSize: 19, fontWeight: '900' }}>Match Overview</Text>
        </View>
        <Text style={{ color: colors.muted, fontSize: 14.5, lineHeight: 22, marginTop: 10 }}>
          {sides[1].name
            ? `${sides[0].name} take on ${sides[1].name} in the ${headerTitle}${match?.round ? ` ${match.round}` : ''}.`
            : `${sides[0].name} — ${headerTitle}.`}
          {live
            ? ` Live now${event ? '' : `, score ${sides[0].score} : ${sides[1].score}`}.`
            : ended ? ' This match has ended.'
              : kickoffMs ? ` Kickoff ${fmtKickoff(kickoffMs)}${countdown ? ` (${countdown})` : ''}.` : ''}
        </Text>
      </View>

      <View style={{ paddingHorizontal: tokens.screenPad, marginTop: 18 }}>
        {ended ? (
          <View style={{
            alignItems: 'center', padding: 20, borderRadius: tokens.radiusCard,
            backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder,
          }}>
            <Ionicons name="flag-outline" size={34} color={colors.muted} />
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15, marginTop: 10 }}>
              This match has ended
            </Text>
            <Text style={{ color: colors.muted, textAlign: 'center', lineHeight: 19, marginTop: 5 }}>
              {(highlightClips.length || replayClips.length)
                ? 'Watch the highlights and replay below.'
                : 'Highlights will appear here when they are available. Check the Sports tab for the latest clips.'}
            </Text>
          </View>
        ) : resolving && live ? (
          <View style={{
            flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
            backgroundColor: colors.card, borderRadius: 999, paddingVertical: 15,
            borderWidth: 1, borderColor: colors.glassBorder,
          }}>
            <ActivityIndicator color={colors.accent} />
            <Text style={{ color: colors.muted, fontWeight: '800', fontSize: 14 }}>Loading stream…</Text>
          </View>
        ) : sources.length ? (
          <Text style={{ color: colors.muted, textAlign: 'center', fontSize: 12.5, fontWeight: '700' }}>
            Tap the play button above to {live ? 'watch live' : 'watch'}.
          </Text>
        ) : live ? (
          <View style={{
            alignItems: 'center', padding: 20, borderRadius: tokens.radiusCard,
            backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder,
          }}>
            <Ionicons name="tv-outline" size={34} color={colors.muted} />
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15, marginTop: 10 }}>
              No stream available yet
            </Text>
            <Text style={{ color: colors.muted, textAlign: 'center', lineHeight: 19, marginTop: 5 }}>
              This match is live, but no stream is available for it right now. Try again in a few minutes.
            </Text>
            <PressableScale
              onPress={retry}
              style={{
                marginTop: 15, paddingHorizontal: 26, paddingVertical: 11,
                borderRadius: 999, backgroundColor: colors.accent,
              }}>
              <Text style={{ color: colors.onAccent, fontWeight: '800' }}>Retry</Text>
            </PressableScale>
          </View>
        ) : null}
      </View>

      {highlightClips.length ? (
        <ClipRail title="Highlights" clips={highlightClips} navigation={navigation}
          onSeeAll={() => navigation.navigate('SportsClips')} />
      ) : null}
      {replayClips.length ? (
        <ClipRail title="Replays" clips={replayClips} navigation={navigation}
          onSeeAll={() => navigation.navigate('SportsClips')} />
      ) : null}
      {sameLeague.length ? (
        <View>
          <SectionHeader title={`More from ${match?.league}`} icon="trophy-outline"
            onSeeAll={() => navigation.navigate('SportsLeague', { league: match?.league })} />
          {sameLeague.map((m) => <MatchRow key={m.id} match={m} navigation={navigation} />)}
        </View>
      ) : null}
      {!highlightClips.length && (homeQ.data?.highlights?.length ?? 0) ? (
        <ClipRail title="Latest Highlights" clips={homeQ.data!.highlights} navigation={navigation}
          onSeeAll={() => navigation.navigate('SportsClips')} />
      ) : null}
      {!replayClips.length && (homeQ.data?.replays?.length ?? 0) ? (
        <ClipRail title="Latest Replays" clips={homeQ.data!.replays} navigation={navigation}
          onSeeAll={() => navigation.navigate('SportsClips')} />
      ) : null}
      {!sameLeague.length && (homeQ.data?.matches?.length ?? 0) ? (
        <View>
          <SectionHeader title="More Matches" icon="football-outline"
            onSeeAll={() => navigation.navigate('SportsLeague', { league: match?.league })} />
          {(homeQ.data!.matches).filter((m) => m.id !== match?.id).slice(0, 5)
            .map((m) => <MatchRow key={m.id} match={m} navigation={navigation} />)}
        </View>
      ) : null}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// Sports v2 (Max sketch 2026-12-19): Highlights & Replays page, clip page,
// league/fixtures page. Real backend fields only — API has no league logos,
// lineups, scorers, stats or standings, so none are faked.
// ---------------------------------------------------------------------------
function ClipCard({ clip, width, navigation }: { clip: SportsClip; width: number; navigation: any }) {
  const { colors } = useTheme();
  return (
    <PressableScale style={{ width }} accessibilityLabel={clip.title || 'Sports clip'}
      onPress={() => openClip(navigation, clip)}>
      <View style={{
        width, height: width * 0.5625, borderRadius: tokens.radiusPoster, overflow: 'hidden',
        backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder,
      }}>
        <CachedImage uri={clip.cover} widthPx={520} recyclingKey={clip.id} style={{ width: '100%', height: '100%' }} />
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <View style={{
            width: 42, height: 42, borderRadius: 21, backgroundColor: colors.badgeBg,
            alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.glassBorder,
          }}>
            <Ionicons name="play" size={19} color="#fff" style={{ marginLeft: 2 }} />
          </View>
        </View>
        {clip.durationSec ? (
          <View style={{
            position: 'absolute', left: 8, top: 8, paddingHorizontal: 7, paddingVertical: 3,
            borderRadius: 7, backgroundColor: colors.badgeBg,
          }}>
            <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{fmtDuration(clip.durationSec)}</Text>
          </View>
        ) : null}
      </View>
      <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700', fontSize: 13, lineHeight: 17, marginTop: 7, minHeight: 34 }}>
        {clip.title || 'Sports clip'}
      </Text>
      {clip.source ? (
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: tokens.type.meta, marginTop: 2 }}>{clip.source}</Text>
      ) : null}
    </PressableScale>
  );
}

export function SportsClipsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const homeQ = useQuery({ queryKey: ['sportsHome'], queryFn: sportsService.home, staleTime: 60_000 });
  const highlights = (homeQ.data?.highlights ?? []).filter(isPlayableClip);
  const replays = (homeQ.data?.replays ?? []).filter(isPlayableClip);
  const width = Dimensions.get('window').width;
  const cardW = (width - tokens.screenPad * 2 - tokens.railGap) / 2;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={homeQ.isRefetching} onRefresh={() => homeQ.refetch()} tintColor={colors.accent} />}>
      <ScreenHeader title="Highlights & Replays" subtitle="Clips and full-match replays" navigation={navigation} showBack />
      {homeQ.isLoading ? (
        <View style={{ paddingHorizontal: tokens.screenPad, gap: 12 }}>
          <Skeleton width="100%" height={180} radius={tokens.radiusCard} />
          <Skeleton width="100%" height={180} radius={tokens.radiusCard} />
        </View>
      ) : homeQ.isError && !highlights.length && !replays.length ? (
        <ErrorState message="Highlights are unavailable right now. Check your connection and try again."
          onRetry={() => homeQ.refetch()} />
      ) : !highlights.length && !replays.length ? (
        <EmptyState icon="football-outline" message="No highlights or replays returned right now. Pull down to refresh." />
      ) : (
        <>
          {highlights.length ? (
            <View>
              <SectionHeader title="Highlights" icon="flash-outline" badge={`${highlights.length} clips`} />
              <View style={{
                flexDirection: 'row', flexWrap: 'wrap', gap: tokens.railGap,
                paddingHorizontal: tokens.screenPad,
              }}>
                {highlights.map((c, i) => <ClipCard key={`${c.id || c.url}-${i}`} clip={c} width={cardW} navigation={navigation} />)}
              </View>
            </View>
          ) : null}
          {replays.length ? (
            <View>
              <SectionHeader title="Full Replays" icon="play-circle-outline" badge={`${replays.length} clips`} />
              <View style={{ paddingHorizontal: tokens.screenPad, gap: 16 }}>
                {replays.map((c, i) => (
                  <ClipCard key={`${c.id || c.url}-${i}`} clip={c} width={width - tokens.screenPad * 2} navigation={navigation} />
                ))}
              </View>
            </View>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

export function SportsClipScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const clip: SportsClip = route?.params?.clip;
  const homeQ = useQuery({ queryKey: ['sportsHome'], queryFn: sportsService.home, staleTime: 60_000 });
  const dayRange = useMemo(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    return { startTime: start.getTime(), endTime: start.getTime() + 86_400_000 };
  }, []);
  const dayQ = useQuery({
    queryKey: ['sportsDay', dayRange.startTime],
    queryFn: () => sportsService.dayMatches(dayRange.startTime, dayRange.endTime),
    staleTime: 60_000,
  });
  const highlights = (homeQ.data?.highlights ?? []).filter(isPlayableClip);
  const replays = (homeQ.data?.replays ?? []).filter(isPlayableClip);
  const isReplay = !!clip && replays.some((c) => (c.id || c.url) === (clip.id || clip.url));
  const notCurrent = (c: SportsClip) => (c.id || c.url) !== (clip?.id || clip?.url);
  const sameMatchFirst = (a: SportsClip, b: SportsClip) =>
    Number(!!clip?.matchId && b.matchId === clip.matchId)
    - Number(!!clip?.matchId && a.matchId === clip.matchId);
  const related = [...highlights, ...replays].filter(notCurrent).sort(sameMatchFirst).slice(0, 10);
  const moreHighlights = highlights.filter(notCurrent).sort(sameMatchFirst).slice(0, 10);
  const moreReplays = replays.filter(notCurrent).sort(sameMatchFirst).slice(0, 10);
  // The match this clip belongs to (real backend matchId), plus its league
  // fixtures, so a replay page is filled like the match page — no faked
  // stats/lineups (API does not provide them).
  const allMatches = useMemo(() => {
    const byId = new Map<string, SportsMatch>();
    for (const m of homeQ.data?.matches ?? []) byId.set(m.id, m);
    for (const g of dayQ.data ?? []) for (const m of g.matches) byId.set(m.id, m);
    return [...byId.values()];
  }, [homeQ.data, dayQ.data]);
  const clipMatch = clip?.matchId ? allMatches.find((m) => m.id === clip.matchId) : undefined;
  const sameLeague = clipMatch
    ? allMatches.filter((m) => m.league === clipMatch.league && m.id !== clipMatch.id)
      .sort((a, b) => Number(b.live) - Number(a.live) || a.startTime - b.startTime).slice(0, 5)
    : [];
  const moreMatches = allMatches
    .filter((m) => m.id !== clipMatch?.id)
    .sort((a, b) => Number(b.live) - Number(a.live) || a.startTime - b.startTime).slice(0, 5);
  const watch = () => {
    const source = clip ? clipToSource(clip) : null;
    if (!source) return;
    navigation.navigate('Player', { title: clip.title || 'Sports clip', cover: clip.cover, directSources: [source] });
  };
  if (!clip) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title="Clip" navigation={navigation} showBack />
        <EmptyState icon="football-outline" message="This clip is no longer available." />
      </View>
    );
  }
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 32 }}>
      <ScreenHeader title={isReplay ? 'Full Replay' : 'Sports Clip'} subtitle={clip.source || undefined} navigation={navigation} showBack />
      <PressableScale accessibilityLabel={`Watch ${clip.title || 'clip'}`} onPress={watch}
        style={{ marginHorizontal: tokens.screenPad, borderRadius: 20, overflow: 'hidden',
          backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
        <View style={{ height: 220 }}>
          <CachedImage uri={clip.cover} widthPx={1000} priority="high" style={{ width: '100%', height: '100%' }} />
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
            <View style={{
              width: 72, height: 72, borderRadius: 36, backgroundColor: 'rgba(2,8,23,0.55)',
              borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.75)',
              alignItems: 'center', justifyContent: 'center',
            }}>
              <Ionicons name="play" size={32} color="#fff" style={{ marginLeft: 4 }} />
            </View>
          </View>
          {clip.durationSec ? (
            <View style={{
              position: 'absolute', left: 12, bottom: 12, paddingHorizontal: 8, paddingVertical: 4,
              borderRadius: 8, backgroundColor: colors.badgeBg,
            }}>
              <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{fmtDuration(clip.durationSec)}</Text>
            </View>
          ) : null}
        </View>
      </PressableScale>
      <View style={{ paddingHorizontal: tokens.screenPad, marginTop: 16 }}>
        <Text style={{ color: colors.text, fontSize: 19, fontWeight: '900', lineHeight: 24 }}>
          {clip.title || 'Sports clip'}
        </Text>
        <Text style={{ color: colors.muted, fontSize: 12.5, fontWeight: '700', marginTop: 6 }}>
          {[clip.durationSec ? fmtDuration(clip.durationSec) : '', clip.source].filter(Boolean).join('  •  ')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
          <PressableScale accessibilityLabel="Watch clip" onPress={watch}
            style={{
              flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
              backgroundColor: colors.accent, borderRadius: 999, paddingVertical: 13,
            }}>
            <Ionicons name="play" size={17} color="#fff" />
            <Text style={{ color: '#fff', fontWeight: '900', fontSize: 14.5 }}>Watch</Text>
          </PressableScale>
          <PressableScale accessibilityLabel="Share clip"
            onPress={() => Share.share({ message: `${clip.title || 'Sports clip'} — watch on MaxMovies` }).catch(() => {})}
            style={{
              flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
              paddingHorizontal: 20, borderRadius: 999, backgroundColor: colors.glass,
              borderWidth: 1, borderColor: colors.glassBorder,
            }}>
            <Ionicons name="share-social-outline" size={16} color={colors.text} />
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 14 }}>Share</Text>
          </PressableScale>
        </View>
      </View>
      {clipMatch ? (
        <View>
          <SectionHeader title="This Match" icon="football-outline"
            onSeeAll={() => navigation.navigate('SportsLeague', { league: clipMatch.league })} />
          <MatchRow match={clipMatch} navigation={navigation} />
        </View>
      ) : null}
      {related.length ? (
        <ClipRail title={isReplay ? 'Related Highlights & Replays' : 'Related Clips'}
          clips={related} navigation={navigation}
          onSeeAll={() => navigation.navigate('SportsClips')} />
      ) : null}
      {sameLeague.length ? (
        <View>
          <SectionHeader title={`More from ${clipMatch?.league}`} icon="trophy-outline"
            onSeeAll={() => navigation.navigate('SportsLeague', { league: clipMatch?.league })} />
          {sameLeague.map((m) => <MatchRow key={m.id} match={m} navigation={navigation} />)}
        </View>
      ) : null}
      {moreReplays.length ? (
        <ClipRail title="More Full Replays" clips={moreReplays} navigation={navigation}
          onSeeAll={() => navigation.navigate('SportsClips')} />
      ) : null}
      {moreHighlights.length ? (
        <ClipRail title="More Highlights" clips={moreHighlights} navigation={navigation}
          onSeeAll={() => navigation.navigate('SportsClips')} />
      ) : null}
      {!sameLeague.length && moreMatches.length ? (
        <View>
          <SectionHeader title="Live & Upcoming Matches" icon="football-outline" />
          {moreMatches.map((m) => <MatchRow key={m.id} match={m} navigation={navigation} />)}
        </View>
      ) : null}
    </ScrollView>
  );
}

type LeagueFilter = 'live' | 'today' | 'upcoming' | 'finished';
export function SportsLeagueScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const [league, setLeague] = useState<string>(route?.params?.league ?? '');
  const [filter, setFilter] = useState<LeagueFilter>('today');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const dayRange = useMemo(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    return { startTime: start.getTime(), endTime: start.getTime() + 86_400_000 };
  }, []);
  const dayQ = useQuery({
    queryKey: ['sportsDay', dayRange.startTime],
    queryFn: () => sportsService.dayMatches(dayRange.startTime, dayRange.endTime),
    staleTime: 60_000, refetchInterval: 60_000,
  });
  const homeQ = useQuery({ queryKey: ['sportsHome'], queryFn: sportsService.home, staleTime: 60_000 });
  const groups = useMemo(() => {
    const merged = new Map<string, SportsMatchGroup>();
    for (const g of dayQ.data ?? []) merged.set(g.league, { ...g, matches: [...g.matches] });
    for (const m of homeQ.data?.matches ?? []) {
      const g = merged.get(m.league) ?? { league: m.league, leagueId: m.leagueId, matches: [] };
      if (!g.matches.some((x) => x.id === m.id)) g.matches.push(m);
      merged.set(m.league, g);
    }
    return [...merged.values()].filter((g) => g.league && g.matches.length);
  }, [dayQ.data, homeQ.data]);
  useEffect(() => {
    if (groups.length && !groups.some((g) => g.league === league)) setLeague(groups[0].league);
  }, [groups, league]);
  const group = groups.find((g) => g.league === league);
  const matches = (group?.matches ?? []).slice()
    .sort((a, b) => Number(b.live) - Number(a.live) || a.startTime - b.startTime);
  const visible = matches.filter((m) => filter === 'today'
    || (filter === 'live' && m.live)
    || (filter === 'upcoming' && !m.live && !m.ended)
    || (filter === 'finished' && m.ended));
  const featured = visible.find((m) => m.live) ?? visible[0];
  const rest = visible.filter((m) => m.id !== featured?.id);
  const season = matches.find((m) => m.season)?.season;
  const heroWidth = Dimensions.get('window').width - tokens.screenPad * 2;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={dayQ.isRefetching || homeQ.isRefetching}
        onRefresh={() => { dayQ.refetch(); homeQ.refetch(); }} tintColor={colors.accent} />}>
      <ScreenHeader title={league || 'League'} subtitle={season ? `Season ${season}` : 'Fixtures today'}
        navigation={navigation} showBack />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingHorizontal: tokens.screenPad, paddingBottom: 6 }}>
        {([
          ['live', `Live (${matches.filter((m) => m.live).length})`],
          ['today', `Today (${matches.length})`],
          ['upcoming', `Upcoming (${matches.filter((m) => !m.live && !m.ended).length})`],
          ['finished', `Finished (${matches.filter((m) => m.ended).length})`],
        ] as [LeagueFilter, string][]).map(([key, label]) => (
          <Chip key={key} label={label} active={filter === key} onPress={() => setFilter(key)} />
        ))}
      </ScrollView>
      {dayQ.isLoading && homeQ.isLoading ? (
        <View style={{ paddingHorizontal: tokens.screenPad, gap: 12, marginTop: 10 }}>
          <Skeleton width="100%" height={210} radius={22} />
          <Skeleton width="100%" height={86} radius={tokens.radiusCard} />
        </View>
      ) : !groups.length ? (
        <EmptyState icon="football-outline" message="No fixtures returned today. Pull down to refresh." />
      ) : !visible.length ? (
        <EmptyState icon="football-outline"
          message={`No ${filter} matches in ${league} today. Try another filter.`} />
      ) : (
        <>
          {featured ? (
            <View style={{ paddingHorizontal: tokens.screenPad, marginTop: 8 }}>
              <HeroCard match={featured} now={now} width={heroWidth} navigation={navigation} />
            </View>
          ) : null}
          {rest.length ? (
            <View>
              <SectionHeader title="Fixtures" badge={`${visible.length}`} />
              {rest.map((m) => <MatchRow key={m.id} match={m} navigation={navigation} />)}
            </View>
          ) : null}
        </>
      )}
      {groups.length > 1 ? (
        <View>
          <SectionHeader title="Other leagues today" icon="trophy-outline" />
          <View style={{
            flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: tokens.screenPad,
          }}>
            {groups.filter((g) => g.league !== league).map((g) => (
              <Chip key={g.league} label={`${g.league} (${g.matches.length})`}
                active={false} onPress={() => { setLeague(g.league); setFilter('today'); }} />
            ))}
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

export default SportsScreen;
