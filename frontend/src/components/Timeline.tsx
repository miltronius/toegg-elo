import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Player, Match, EloHistory, Season } from "../lib/supabase";
import { didLose, didWin } from "../lib/eloHistory";
import { DATE_LOCALE } from "../lib/i18n";
import type { PlayerAchievementRow } from "../lib/achievements";
import { ACHIEVEMENT_DEFINITIONS } from "../lib/achievements";
import {
  daysToReveal,
  visibleItems,
  withSeasonBands,
} from "../lib/timelineSeasons";
import { matchHasPlayers } from "../lib/matchFilter";
import { SectionNav } from "./SectionNav";
import { PlayerFilter } from "./PlayerFilter";

interface DashboardProps {
  players: Player[];
  matches: Match[];
  eloHistory: Map<string, EloHistory[]>;
  allAchievementRows: PlayerAchievementRow[];
  seasons: Season[];
  /** Season Awards vote nudge (App builds it), shown under the title. */
  awardNudge?: ReactNode;
}

type MatchEvent = {
  type: "match";
  time: string;
  match: Match;
  eloChanges: EloHistory[];
};

type AchievementEvent = {
  type: "achievement";
  time: string;
  row: PlayerAchievementRow;
};

type RankChangeEvent = {
  type: "rank_change";
  playerId: string;
  fromRank: number;
  toRank: number;
};

type FirstGameEvent = {
  type: "first_game";
  playerId: string;
  rank: number;
};

type SeasonStanding = {
  playerId: string;
  elo: number;
  wins: number;
  losses: number;
};

type SeasonTransitionEvent = {
  type: "season_transition";
  endedSeason: Season;
  startedSeason: Season;
  // Final standings of the ended season, best first (up to 5 entries).
  standings: SeasonStanding[];
};

// A season that began without a previous one ending that day - the very first.
type SeasonStartEvent = { type: "season_start"; season: Season };

type EventGroup =
  | { kind: "season"; event: SeasonTransitionEvent }
  | { kind: "season_start"; event: SeasonStartEvent }
  | { kind: "matches"; events: MatchEvent[] }
  | { kind: "achievements"; events: AchievementEvent[] }
  | { kind: "rankings"; events: (RankChangeEvent | FirstGameEvent)[] };

type DaySection = {
  date: string;
  groups: EventGroup[];
};

function buildTimeline(
  players: Player[],
  matches: Match[],
  eloHistory: Map<string, EloHistory[]>,
  allAchievementRows: PlayerAchievementRow[],
  seasons: Season[],
): DaySection[] {
  if (matches.length === 0) return [];

  // Build season transition lookup: date → { ended, started }
  const sortedSeasons = [...seasons].sort((a, b) => a.number - b.number);
  const transitionByDate = new Map<string, SeasonTransitionEvent>();
  for (const s of sortedSeasons) {
    if (!s.ended_at) continue;
    const next = sortedSeasons.find((ns) => ns.number === s.number + 1);
    if (!next) continue;
    const day = s.ended_at.slice(0, 10);
    transitionByDate.set(day, {
      type: "season_transition",
      endedSeason: s,
      startedSeason: next,
      standings: [],
    });
  }

  // Seasons whose start no transition announces (the first one) get their own.
  const startByDate = new Map<string, SeasonStartEvent>();
  const startedByTransition = new Set(
    [...transitionByDate.values()].map((tr) => tr.startedSeason.id),
  );
  for (const s of sortedSeasons) {
    if (startedByTransition.has(s.id)) continue;
    startByDate.set(s.started_at.slice(0, 10), { type: "season_start", season: s });
  }

  // Build match-id → elo entries lookup
  const historyByMatchId = new Map<string, EloHistory[]>();
  for (const entries of eloHistory.values()) {
    for (const entry of entries) {
      if (!entry.match_id) continue;
      const arr = historyByMatchId.get(entry.match_id) ?? [];
      arr.push(entry);
      historyByMatchId.set(entry.match_id, arr);
    }
  }

  // Build flat elo history sorted ASC, excluding inactivity penalties
  const allEntries = Array.from(eloHistory.values())
    .flat()
    .filter((e) => e.match_id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  // Group entries by date
  const entriesByDate = new Map<string, EloHistory[]>();
  for (const entry of allEntries) {
    const day = entry.created_at.slice(0, 10);
    const arr = entriesByDate.get(day) ?? [];
    arr.push(entry);
    entriesByDate.set(day, arr);
  }

  // Group matches by date
  const matchesByDate = new Map<string, Match[]>();
  for (const m of matches) {
    const day = m.created_at.slice(0, 10);
    const arr = matchesByDate.get(day) ?? [];
    arr.push(m);
    matchesByDate.set(day, arr);
  }

  // Group achievements by date
  const achievementsByDate = new Map<string, PlayerAchievementRow[]>();
  for (const row of allAchievementRows) {
    const day = row.unlocked_at.slice(0, 10);
    const arr = achievementsByDate.get(day) ?? [];
    arr.push(row);
    achievementsByDate.set(day, arr);
  }

  // Season ELO reconstruction - keyed by season_id, each player starts at 1500
  const seasonElos = new Map<string, Map<string, number>>();
  const seasonWins = new Map<string, Map<string, number>>();
  const seasonLosses = new Map<string, Map<string, number>>();

  const getSeasonElos = (seasonId: string): Map<string, number> => {
    if (!seasonElos.has(seasonId)) {
      seasonElos.set(seasonId, new Map(players.map((p) => [p.id, 1500])));
    }
    return seasonElos.get(seasonId)!;
  };

  const getSeasonWins = (seasonId: string): Map<string, number> => {
    if (!seasonWins.has(seasonId)) seasonWins.set(seasonId, new Map());
    return seasonWins.get(seasonId)!;
  };

  const getSeasonLosses = (seasonId: string): Map<string, number> => {
    if (!seasonLosses.has(seasonId)) seasonLosses.set(seasonId, new Map());
    return seasonLosses.get(seasonId)!;
  };

  const seasonWinrate = (seasonId: string, playerId: string): number => {
    const w = getSeasonWins(seasonId).get(playerId) ?? 0;
    const l = getSeasonLosses(seasonId).get(playerId) ?? 0;
    const t = w + l;
    return t > 0 ? w / t : 0;
  };

  const activeDates = [...matchesByDate.keys()].sort();
  const rankChangesForDay = new Map<
    string,
    (RankChangeEvent | FirstGameEvent)[]
  >();
  // Track which players have played at least once per season
  const activePlayers = new Map<string, Set<string>>();

  const getActivePlayers = (seasonId: string): Set<string> => {
    if (!activePlayers.has(seasonId)) activePlayers.set(seasonId, new Set());
    return activePlayers.get(seasonId)!;
  };

  for (const date of activeDates) {
    // Determine the season for this day from the first match
    const seasonId = matchesByDate.get(date)?.[0]?.season_id ?? null;
    if (!seasonId) continue;

    const elosForSeason = getSeasonElos(seasonId);
    const seasonActivePlayers = getActivePlayers(seasonId);

    // Rank before applying today's changes (active players only)
    const rankBefore = new Map<string, number>();
    [...elosForSeason.entries()]
      .filter(([id]) => seasonActivePlayers.has(id))
      .sort(
        (a, b) =>
          b[1] - a[1] ||
          seasonWinrate(seasonId, b[0]) - seasonWinrate(seasonId, a[0]),
      )
      .forEach(([id], i) => rankBefore.set(id, i + 1));

    // Apply all elo changes for this day (season-filtered entries only)
    for (const entry of entriesByDate.get(date) ?? []) {
      if (entry.season_id !== seasonId) continue;
      const current = elosForSeason.get(entry.player_id) ?? 1500;
      const delta = entry.elo_after - entry.elo_before;
      elosForSeason.set(entry.player_id, current + delta);
      seasonActivePlayers.add(entry.player_id);
      if (didWin(entry)) {
        const w = getSeasonWins(seasonId);
        w.set(entry.player_id, (w.get(entry.player_id) ?? 0) + 1);
      } else if (didLose(entry)) {
        const l = getSeasonLosses(seasonId);
        l.set(entry.player_id, (l.get(entry.player_id) ?? 0) + 1);
      }
    }

    // Rank after (active players only)
    const rankAfter = new Map<string, number>();
    [...elosForSeason.entries()]
      .filter(([id]) => seasonActivePlayers.has(id))
      .sort(
        (a, b) =>
          b[1] - a[1] ||
          seasonWinrate(seasonId, b[0]) - seasonWinrate(seasonId, a[0]),
      )
      .forEach(([id], i) => rankAfter.set(id, i + 1));

    const events: (RankChangeEvent | FirstGameEvent)[] = [];
    for (const player of players) {
      const after = rankAfter.get(player.id);
      const before = rankBefore.get(player.id);
      if (after === undefined) continue;
      if (before === undefined) {
        // First game this season
        events.push({ type: "first_game", playerId: player.id, rank: after });
      } else if (before !== after) {
        events.push({
          type: "rank_change",
          playerId: player.id,
          fromRank: before,
          toRank: after,
        });
      }
    }
    // Sort: best ranks (lowest number) first
    events.sort((a, b) => {
      const rankA = a.type === "first_game" ? a.rank : a.toRank;
      const rankB = b.type === "first_game" ? b.rank : b.toRank;
      return rankA - rankB;
    });
    if (events.length > 0) rankChangesForDay.set(date, events);
  }

  // Now that season ELOs are fully accumulated, compute each ended season's
  // final standings (same ranking rule as the leaderboard: ELO, then winrate).
  for (const transition of transitionByDate.values()) {
    const seasonId = transition.endedSeason.id;
    const elos = seasonElos.get(seasonId);
    if (!elos) continue;
    const active = getActivePlayers(seasonId);
    transition.standings = [...elos.entries()]
      .filter(([id]) => active.has(id))
      .sort(
        (a, b) =>
          b[1] - a[1] ||
          seasonWinrate(seasonId, b[0]) - seasonWinrate(seasonId, a[0]),
      )
      .slice(0, 5)
      .map(([id, elo]) => ({
        playerId: id,
        elo: Math.round(elo),
        wins: getSeasonWins(seasonId).get(id) ?? 0,
        losses: getSeasonLosses(seasonId).get(id) ?? 0,
      }));
  }

  // Collect all dates: match days, season transition and start days, and days
  // something was earned without a game (Democracy!, That's Me!, award wins).
  const allDates = [
    ...new Set([
      ...activeDates,
      ...transitionByDate.keys(),
      ...startByDate.keys(),
      ...achievementsByDate.keys(),
    ]),
  ].sort();

  // Build day sections (newest first)
  const daySections: DaySection[] = [];

  for (const date of [...allDates].reverse()) {
    const groups: EventGroup[] = [];

    // Matches group (sorted newest first within day)
    const dayMatches = (matchesByDate.get(date) ?? [])
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (dayMatches.length > 0) {
      groups.push({
        kind: "matches",
        events: dayMatches.map((match) => ({
          type: "match" as const,
          time: match.created_at,
          match,
          eloChanges: historyByMatchId.get(match.id) ?? [],
        })),
      });
    }

    // Season transition / start (shown first)
    const transition = transitionByDate.get(date);
    if (transition) groups.unshift({ kind: "season", event: transition });
    const start = startByDate.get(date);
    if (start) groups.unshift({ kind: "season_start", event: start });

    // Rankings group
    const dayRankChanges = rankChangesForDay.get(date) ?? [];
    if (dayRankChanges.length > 0) {
      groups.push({ kind: "rankings", events: dayRankChanges });
    }

    // Achievements group (newest first, then by player name, then achievement id)
    const dayAchievements = (achievementsByDate.get(date) ?? [])
      .slice()
      .sort((a, b) => {
        const timeDiff = b.unlocked_at.localeCompare(a.unlocked_at);
        if (timeDiff !== 0) return timeDiff;
        const nameA = players.find((p) => p.id === a.player_id)?.name ?? "";
        const nameB = players.find((p) => p.id === b.player_id)?.name ?? "";
        const nameDiff = nameA.localeCompare(nameB);
        if (nameDiff !== 0) return nameDiff;
        return a.achievement_id.localeCompare(b.achievement_id);
      });
    if (dayAchievements.length > 0) {
      groups.push({
        kind: "achievements",
        events: dayAchievements.map((row) => ({
          type: "achievement" as const,
          time: row.unlocked_at,
          row,
        })),
      });
    }

    if (groups.length > 0) daySections.push({ date, groups });
  }

  return daySections;
}

/**
 * The timeline narrowed to `playerIds` (#107). Runs on the finished timeline
 * rather than on its inputs, so ranks and podiums are still the league's real
 * ones - filtering the matches first would rank the picked players among
 * themselves. Matches need all picked players (`matchHasPlayers`); rank
 * changes and achievements are kept for any of them; season starts and ends
 * always stay, as they frame everything else. Days left empty are dropped.
 */
function filterDaySections(
  days: DaySection[],
  playerIds: readonly string[],
): DaySection[] {
  if (playerIds.length === 0) return days;
  const picked = new Set(playerIds);
  const result: DaySection[] = [];
  for (const day of days) {
    const groups: EventGroup[] = [];
    for (const group of day.groups) {
      if (group.kind === "matches") {
        const events = group.events.filter((e) => matchHasPlayers(e.match, playerIds));
        if (events.length > 0) groups.push({ kind: "matches", events });
      } else if (group.kind === "achievements") {
        const events = group.events.filter((e) => picked.has(e.row.player_id));
        if (events.length > 0) groups.push({ kind: "achievements", events });
      } else if (group.kind === "rankings") {
        const events = group.events.filter((e) => picked.has(e.playerId));
        if (events.length > 0) groups.push({ kind: "rankings", events });
      } else {
        groups.push(group);
      }
    }
    if (groups.length > 0) result.push({ date: day.date, groups });
  }
  return result;
}

function formatDay(date: string, t: TFunction): string {
  const d = new Date(date + "T12:00:00Z");
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  if (date === today) return t("timeline.today");
  if (date === yesterday) return t("timeline.yesterday");
  return d.toLocaleDateString(DATE_LOCALE, {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(DATE_LOCALE, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/** "Since 04.09.2026 · planned end 30.11.2026" or "01.06.2026 – 04.09.2026". */
function seasonDates(season: Season, t: TFunction): string {
  const start = formatShortDate(season.started_at);
  if (season.ended_at) {
    return t("timeline.seasonRange", { start, end: formatShortDate(season.ended_at) });
  }
  const since = t("timeline.seasonSince", { start });
  return season.planned_end_at
    ? `${since} · ${t("timeline.seasonPlannedEnd", { date: formatShortDate(season.planned_end_at) })}`
    : since;
}

const seasonAnchor = (season: Season) => `timeline-season-${season.number}`;

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(DATE_LOCALE, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

const PLACE_MEDALS: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" };

function SeasonPodium({
  standings,
  endedSeason,
  playerMap,
  t,
}: {
  standings: SeasonStanding[];
  endedSeason: Season;
  playerMap: Map<string, Player>;
  t: TFunction;
}) {
  if (standings.length === 0) return null;

  const ranked = standings.map((s, i) => ({ ...s, place: i + 1 }));
  const top3 = ranked.slice(0, 3);
  const mentions = ranked.slice(3, 5);
  // Pedestal order: 2nd, 1st, 3rd (classic podium layout)
  const pedestal = [top3[1], top3[0], top3[2]].filter(Boolean) as typeof top3;

  return (
    <div className="season-podium">
      <div className="season-podium-title">
        {t("timeline.finalStandings", { number: endedSeason.number })}
      </div>
      <div className="season-podium-pedestals">
        {pedestal.map((s) => (
          <div
            key={s.playerId}
            className={`season-podium-place season-podium-place--${s.place}`}
          >
            <div className="season-podium-name">
              {playerMap.get(s.playerId)?.name ?? "?"}
            </div>
            <div className="season-podium-elo">{s.elo}</div>
            <div className="season-podium-block">
              <span className="season-podium-medal">
                {PLACE_MEDALS[s.place]}
              </span>
              <span className="season-podium-rank">#{s.place}</span>
            </div>
          </div>
        ))}
      </div>
      {mentions.length > 0 && (
        <div className="season-podium-mentions">
          {mentions.map((s) => (
            <span key={s.playerId} className="season-podium-mention">
              <span className="season-podium-mention-rank">#{s.place}</span>
              <span className="season-podium-mention-name">
                {playerMap.get(s.playerId)?.name ?? "?"}
              </span>
              <span className="season-podium-mention-elo">{s.elo}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function Timeline({
  players,
  matches,
  eloHistory,
  allAchievementRows,
  seasons,
  awardNudge,
}: DashboardProps) {
  const { t } = useTranslation();
  const GROUP_LABELS: Record<EventGroup["kind"], string> = {
    season: "",
    season_start: "",
    matches: t("timeline.groupMatches"),
    achievements: t("timeline.groupAchievements"),
    rankings: t("timeline.groupRankings"),
  };
  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players],
  );

  const daySections = useMemo(
    () =>
      buildTimeline(players, matches, eloHistory, allAchievementRows, seasons),
    [players, matches, eloHistory, allAchievementRows, seasons],
  );
  const [filterPlayerIds, setFilterPlayerIds] = useState<string[]>([]);
  const shownDays = useMemo(
    () => filterDaySections(daySections, filterPlayerIds),
    [daySections, filterPlayerIds],
  );
  const hasFilteredMatches = shownDays.some((d) =>
    d.groups.some((g) => g.kind !== "season" && g.kind !== "season_start"),
  );

  // Render only the most recent day-sections; the full timeline is still
  // computed above (correctness). We start small and append more batches via
  // infinite scroll as a sentinel near the bottom comes into view.
  const INITIAL_DAYS = 7;
  const BATCH_DAYS = 7;
  const [visibleCount, setVisibleCount] = useState(INITIAL_DAYS);
  const hasMore = shownDays.length > visibleCount;

  // Each season's band above its days; only the bands and days in reach of
  // the rendered days are drawn (see visibleItems).
  const items = useMemo(() => withSeasonBands(shownDays, seasons), [shownDays, seasons]);
  const shownItems = visibleItems(items, visibleCount);
  const seasonsNewestFirst = useMemo(
    () => [...seasons].sort((a, b) => b.number - a.number),
    [seasons],
  );
  // The list of contents can point at a season whose band isn't rendered yet:
  // render enough older days for it (plus a batch of its own), then it scrolls.
  const revealSeason = (anchor: string) => {
    const season = seasonsNewestFirst.find((s) => seasonAnchor(s) === anchor);
    if (!season) return;
    const needed = daysToReveal(items, season.id) + BATCH_DAYS - 1;
    setVisibleCount((c) => Math.max(c, needed));
  };

  // Load the next batch shortly before the sentinel reaches the viewport, so
  // content is attached to the bottom without the user hitting a hard stop.
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!hasMore) return;
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((c) => c + BATCH_DAYS);
        }
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, visibleCount]);

  if (daySections.length === 0) {
    return (
      <div className="card">
        <h2>{t("timeline.title")}</h2>
        {awardNudge}
        <p className="text-center text-text-light py-8">
          {t("timeline.empty")}
        </p>
      </div>
    );
  }

  return (
    <div className="with-section-nav">
      <SectionNav
        label={t("timeline.contents")}
        entries={seasonsNewestFirst.map((season) => ({
          id: seasonAnchor(season),
          label: `S${season.number} · ${season.name}`,
          detail: seasonDates(season, t),
        }))}
        onReveal={revealSeason}
      />
      <div className="card">
        <div className="flex items-start justify-between flex-wrap gap-2.5 mb-4">
          <h2 className="m-0">{t("timeline.title")}</h2>
          <PlayerFilter
            players={players}
            value={filterPlayerIds}
            onChange={(ids) => {
              setFilterPlayerIds(ids);
              setVisibleCount(INITIAL_DAYS);
            }}
          />
        </div>
        {awardNudge}
        {filterPlayerIds.length > 0 && !hasFilteredMatches && (
          <p className="text-center text-text-light py-8">
            {t("timeline.noFilterMatch")}
          </p>
        )}
        <div className="dashboard-timeline">
          {shownItems.map((item) => {
            if (item.kind === "season") {
              const season = item.season;
              return (
                <div
                  key={`season-${season.id}`}
                  id={seasonAnchor(season)}
                  tabIndex={-1}
                  className={`timeline-season-band nav-section${season.ended_at ? "" : " is-running"}`}
                >
                  <span className="timeline-season-band-name">
                    S{season.number} · {season.name}
                  </span>
                  <span className="timeline-season-band-dates">{seasonDates(season, t)}</span>
                </div>
              );
            }
            const day = item.day;
            return (
              <div key={day.date} className="dashboard-day">
                <div className="dashboard-day-header">{formatDay(day.date, t)}</div>
                <div className="dashboard-groups">
                  {day.groups.map((group) => (
                    <div key={group.kind}>
                      <div className="dashboard-group-label">
                        {GROUP_LABELS[group.kind]}
                      </div>
                      <div className="dashboard-events">
                        {group.kind === "matches" &&
                          group.events.map((event, i) => {
                            const m = event.match;
                            const aWon = m.winning_team === "A";
                            const winners = aWon
                              ? [m.team_a_player_1_id, m.team_a_player_2_id]
                              : [m.team_b_player_1_id, m.team_b_player_2_id];
                            const losers = aWon
                              ? [m.team_b_player_1_id, m.team_b_player_2_id]
                              : [m.team_a_player_1_id, m.team_a_player_2_id];

                            const renderPlayer = (
                              id: string,
                              isWinner: boolean,
                            ) => {
                              const name = playerMap.get(id)?.name ?? "?";
                              const h = event.eloChanges.find(
                                (e) => e.player_id === id,
                              );
                              const delta = h ? h.elo_after - h.elo_before : null;
                              return (
                                <span key={id} className="dashboard-player-inline">
                                  <span
                                    className={
                                      isWinner
                                        ? "dashboard-match-winner"
                                        : "dashboard-match-loser"
                                    }
                                  >
                                    {name}
                                  </span>
                                  {delta !== null && (
                                    <span
                                      className={`dashboard-elo-delta ${delta >= 0 ? "positive" : "negative"}`}
                                    >
                                      {delta >= 0 ? "+" : ""}
                                      {delta}
                                    </span>
                                  )}
                                </span>
                              );
                            };

                            return (
                              <div key={i} className="dashboard-event">
                                <span className="dashboard-event-icon">⚽</span>
                                <span className="dashboard-event-time">
                                  {formatTime(event.time)}
                                </span>
                                <span className="dashboard-event-body">
                                  {winners.map((id, j) => (
                                    <span key={id}>
                                      {j > 0 && (
                                        <span className="dashboard-match-sep">
                                          {" "}
                                          &{" "}
                                        </span>
                                      )}
                                      {renderPlayer(id, true)}
                                    </span>
                                  ))}
                                  {/* Only on recorded series - a legacy match has
                                      no tally, just a winner. */}
                                  {m.games && (
                                    <span className="dashboard-match-score">
                                      {aWon ? m.team_a_games : m.team_b_games}
                                      {"-"}
                                      {aWon ? m.team_b_games : m.team_a_games}
                                    </span>
                                  )}
                                  <span className="dashboard-match-vs">
                                    {t("timeline.wonVs")}
                                  </span>
                                  {losers.map((id, j) => (
                                    <span key={id}>
                                      {j > 0 && (
                                        <span className="dashboard-match-sep">
                                          {" "}
                                          &{" "}
                                        </span>
                                      )}
                                      {renderPlayer(id, false)}
                                    </span>
                                  ))}
                                </span>
                              </div>
                          );
                        })}

                      {group.kind === "achievements" &&
                        group.events.map((event, i) => {
                          const def = ACHIEVEMENT_DEFINITIONS.find(
                            (d) => d.id === event.row.achievement_id,
                          );
                          const playerName =
                            playerMap.get(event.row.player_id)?.name ?? "?";
                          return (
                            <div key={i} className="dashboard-event">
                              <span className="dashboard-event-icon">
                                {def?.icon ?? "🏅"}
                              </span>
                              <span className="dashboard-event-time">
                                {formatTime(event.time)}
                              </span>
                              <span className="dashboard-event-body">
                                <span className="dashboard-match-winner">
                                  {playerName}
                                </span>
                                {t("timeline.earned")}
                                <span className="dashboard-achievement-name">
                                  "
                                  {def
                                    ? t(
                                        `achievementDefs.${def.id}.name`,
                                        def.name,
                                      )
                                    : event.row.achievement_id}
                                  "
                                </span>
                              </span>
                            </div>
                          );
                        })}

                      {group.kind === "season" && (
                        <>
                          <div className="dashboard-event dashboard-season-transition">
                            <span className="dashboard-event-icon">🏆</span>
                            <span className="dashboard-event-time" />
                            <span className="dashboard-event-body">
                              <span className="dashboard-season-label">
                                {t("timeline.seasonEnded", {
                                  number: group.event.endedSeason.number,
                                  name: group.event.endedSeason.name,
                                })}
                              </span>
                              <span className="dashboard-match-sep"> · </span>
                              <span className="dashboard-season-label">
                                {t("timeline.seasonStarted", {
                                  number: group.event.startedSeason.number,
                                  name: group.event.startedSeason.name,
                                })}
                              </span>
                            </span>
                          </div>
                          <SeasonPodium
                            standings={group.event.standings}
                            endedSeason={group.event.endedSeason}
                            playerMap={playerMap}
                            t={t}
                          />
                        </>
                      )}

                      {group.kind === "season_start" && (
                        <div className="dashboard-event dashboard-season-transition">
                          <span className="dashboard-event-icon">🏁</span>
                          <span className="dashboard-event-time" />
                          <span className="dashboard-event-body">
                            <span className="dashboard-season-label">
                              {t("timeline.seasonStarted", {
                                number: group.event.season.number,
                                name: group.event.season.name,
                              })}
                            </span>
                          </span>
                        </div>
                      )}

                      {group.kind === "rankings" &&
                        group.events.map((event, i) => {
                          const playerName =
                            playerMap.get(event.playerId)?.name ?? "?";
                          if (event.type === "first_game") {
                            return (
                              <div key={i} className="dashboard-event">
                                <span className="dashboard-event-icon">⭐</span>
                                <span className="dashboard-event-time" />
                                <span className="dashboard-event-body">
                                  <span className="dashboard-match-winner">
                                    {playerName}
                                  </span>
                                  {t("timeline.firstGame")}
                                  <span className="dashboard-rank">
                                    #{event.rank}
                                  </span>
                                </span>
                              </div>
                            );
                          }
                          const movedUp = event.fromRank > event.toRank;
                          return (
                            <div key={i} className="dashboard-event">
                              <span className="dashboard-event-icon">
                                {movedUp ? "📈" : "📉"}
                              </span>
                              <span className="dashboard-event-time" />
                              <span className="dashboard-event-body">
                                <span className="dashboard-match-winner">
                                  {playerName}
                                </span>
                                {movedUp
                                  ? t("timeline.movedUp")
                                  : t("timeline.dropped")}
                                <span className="dashboard-rank">
                                  #{event.fromRank}
                                </span>
                                {t("timeline.to")}
                                <span className="dashboard-rank">
                                  #{event.toRank}
                                </span>
                              </span>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            );
          })}
        </div>
        {hasMore && (
          <div
            ref={sentinelRef}
            className="flex justify-center py-6 text-text-light text-sm"
          >
            {t("timeline.loadingOlder")}
          </div>
        )}
      </div>
    </div>
  );
}
