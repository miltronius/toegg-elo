import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ReferenceArea,
  ResponsiveContainer,
} from "recharts";
import { Player, EloHistory, Season, PlayerSeasonStats } from "../lib/supabase";
import { didLose, didWin } from "../lib/eloHistory";
import { DATE_LOCALE } from "../lib/i18n";
import { useMe } from "../contexts/AuthContext";
import { Avatar } from "./Avatar";
import {
  RANKED_MIN_GAMES,
  ROSTER_FILTERS,
  RosterFilter,
  filterRoster,
  isFilterAvailable,
  isRanked,
  resolveRosterFilter,
  rosterCounts,
  rosterFiltersFor,
} from "../lib/rosterFilter";

interface LeaderboardProps {
  players: Player[];
  history: EloHistory[];
  seasons?: Season[];
  selectedSeason?: Season | null;
  onSeasonSelect?: (season: Season | null) => void;
  playerSeasonStats?: PlayerSeasonStats[];
  onPlayerClick?: (player: Player) => void;
}

interface Snapshot {
  player_id: string;
  elo: number;
  rank: number;
  match_index: number;
}

const playerColor = (i: number, total: number) =>
  `hsl(${Math.round((i / Math.max(total, 1)) * 360)}, 85%, 60%)`;

function computePlayerStreaks(history: EloHistory[]): {
  win: Map<string, number>;
  lose: Map<string, number>;
} {
  const byPlayer = new Map<string, EloHistory[]>();
  for (const h of history) {
    if (!h.match_id) continue;
    if (!byPlayer.has(h.player_id)) byPlayer.set(h.player_id, []);
    byPlayer.get(h.player_id)!.push(h);
  }
  const win = new Map<string, number>();
  const lose = new Map<string, number>();
  for (const [playerId, entries] of byPlayer) {
    const sorted = [...entries].sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
    const lastRow = sorted[sorted.length - 1];
    if (!lastRow) continue;
    const lastWon = didWin(lastRow);
    let streak = 0;
    for (let i = sorted.length - 1; i >= 0; i--) {
      // Stop once the trailing run breaks (a win after losses, or vice versa).
      if (didWin(sorted[i]) === lastWon) streak++;
      else break;
    }
    if (streak >= 2) (lastWon ? win : lose).set(playerId, streak);
  }
  return { win, lose };
}

function buildSnapshots(
  players: Player[],
  history: EloHistory[],
  isSeasonView = false,
): Snapshot[] {
  if (!history.length) return [];
  const sorted = [...history].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );
  const matchOrder: string[] = [];
  const byMatch: Record<string, EloHistory[]> = {};
  for (const h of sorted) {
    if (!byMatch[h.match_id]) {
      byMatch[h.match_id] = [];
      matchOrder.push(h.match_id);
    }
    byMatch[h.match_id].push(h);
  }

  // In season view: only rank players who actually appear in this season's history,
  // and normalize their ELOs so everyone starts at 1500.
  const seenPlayerIds = new Set(sorted.map((h) => h.player_id));
  const seasonStartElo: Record<string, number> = {};
  if (isSeasonView) {
    for (const h of sorted) {
      if (seasonStartElo[h.player_id] === undefined) {
        seasonStartElo[h.player_id] = h.elo_before;
      }
    }
  }
  const normalize = (playerId: string, allTimeElo: number) => {
    if (!isSeasonView) return allTimeElo;
    const start = seasonStartElo[playerId];
    return start !== undefined ? 1500 + (allTimeElo - start) : allTimeElo;
  };

  const currentElo: Record<string, number> = {};
  const firstSeen: Record<string, boolean> = {};
  for (const h of sorted) {
    if (!firstSeen[h.player_id]) {
      currentElo[h.player_id] = h.elo_before;
      firstSeen[h.player_id] = true;
    }
  }
  players.forEach((p) => {
    if (currentElo[p.id] === undefined) currentElo[p.id] = p.current_elo;
  });

  const currentWins: Record<string, number> = {};
  const currentLosses: Record<string, number> = {};

  const rankablePlayers = isSeasonView
    ? players.filter((p) => seenPlayerIds.has(p.id))
    : players;

  const snapshots: Snapshot[] = [];
  matchOrder.forEach((matchId, matchIdx) => {
    for (const h of byMatch[matchId]) {
      currentElo[h.player_id] = h.elo_after;
      if (didWin(h))
        currentWins[h.player_id] = (currentWins[h.player_id] ?? 0) + 1;
      else if (didLose(h))
        currentLosses[h.player_id] = (currentLosses[h.player_id] ?? 0) + 1;
    }
    const winrateOf = (id: string) => {
      const w = currentWins[id] ?? 0;
      const l = currentLosses[id] ?? 0;
      const t = w + l;
      return t > 0 ? w / t : 0;
    };
    const ranked = [...rankablePlayers]
      .map((p) => ({
        id: p.id,
        elo: normalize(p.id, currentElo[p.id] ?? p.current_elo),
      }))
      .sort((a, b) => b.elo - a.elo || winrateOf(b.id) - winrateOf(a.id));
    ranked.forEach(({ id, elo }, i) =>
      snapshots.push({
        player_id: id,
        elo,
        rank: i + 1,
        match_index: matchIdx,
      }),
    );
  });
  return snapshots;
}

function buildPath(
  playerId: string,
  matchIndices: number[],
  snapshots: Snapshot[],
  xScale: (m: number) => number,
  yScale: (r: number) => number,
): string {
  const pts = matchIndices
    .map((m) =>
      snapshots.find((s) => s.player_id === playerId && s.match_index === m),
    )
    .filter(Boolean) as Snapshot[];
  if (pts.length < 2) return "";
  return pts
    .map((pt, i) => {
      const x = xScale(pt.match_index),
        y = yScale(pt.rank);
      if (i === 0) return `M ${x} ${y}`;
      const prev = pts[i - 1];
      const cx = (xScale(prev.match_index) + x) / 2;
      return `C ${cx} ${yScale(prev.rank)}, ${cx} ${y}, ${x} ${y}`;
    })
    .join(" ");
}

function buildEloProgressionData(
  players: Player[],
  history: EloHistory[],
  isSeasonView = false,
): Record<string, number | string>[] {
  if (!history.length) return [];
  const sorted = [...history].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );

  // Season view: normalize ELO so each player starts at 1500.
  // elo_history always stores all-time values; season ELO = 1500 + (alltime - season_start).
  const seasonStartElo: Record<string, number> = {};
  if (isSeasonView) {
    for (const h of sorted) {
      if (seasonStartElo[h.player_id] === undefined) {
        seasonStartElo[h.player_id] = h.elo_before;
      }
    }
  }
  const normalize = (playerId: string, allTimeElo: number) => {
    if (!isSeasonView) return allTimeElo;
    const start = seasonStartElo[playerId];
    return start !== undefined ? 1500 + (allTimeElo - start) : allTimeElo;
  };

  const matchOrder: string[] = [];
  const byMatch: Record<string, EloHistory[]> = {};
  for (const h of sorted) {
    if (!byMatch[h.match_id]) {
      byMatch[h.match_id] = [];
      matchOrder.push(h.match_id);
    }
    byMatch[h.match_id].push(h);
  }
  const currentElo: Record<string, number> = {};
  const firstSeen: Record<string, boolean> = {};
  for (const h of sorted) {
    if (!firstSeen[h.player_id]) {
      currentElo[h.player_id] = h.elo_before;
      firstSeen[h.player_id] = true;
    }
  }
  players.forEach((p) => {
    if (currentElo[p.id] === undefined) currentElo[p.id] = p.current_elo;
  });

  const startPoint: Record<string, number | string> = { label: "Start" };
  players.forEach((p) => {
    startPoint[p.name] = normalize(p.id, currentElo[p.id] ?? p.current_elo);
  });
  const data: Record<string, number | string>[] = [startPoint];

  matchOrder.forEach((matchId, idx) => {
    for (const h of byMatch[matchId]) currentElo[h.player_id] = h.elo_after;
    const point: Record<string, number | string> = { label: `M${idx + 1}` };
    players.forEach((p) => {
      point[p.name] = normalize(p.id, currentElo[p.id] ?? p.current_elo);
    });
    data.push(point);
  });
  return data;
}

function buildEloProgressionDataByDate(
  players: Player[],
  history: EloHistory[],
  isSeasonView = false,
  locale = "en",
): Record<string, number | string>[] {
  if (!history.length) return [];
  const sorted = [...history].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );

  // Season view: normalize ELO so each player starts at 1500.
  const seasonStartElo: Record<string, number> = {};
  if (isSeasonView) {
    for (const h of sorted) {
      if (seasonStartElo[h.player_id] === undefined) {
        seasonStartElo[h.player_id] = h.elo_before;
      }
    }
  }
  const normalize = (playerId: string, allTimeElo: number) => {
    if (!isSeasonView) return allTimeElo;
    const start = seasonStartElo[playerId];
    return start !== undefined ? 1500 + (allTimeElo - start) : allTimeElo;
  };

  const currentElo: Record<string, number> = {};
  const firstSeen: Record<string, boolean> = {};
  for (const h of sorted) {
    if (!firstSeen[h.player_id]) {
      currentElo[h.player_id] = h.elo_before;
      firstSeen[h.player_id] = true;
    }
  }
  players.forEach((p) => {
    if (currentElo[p.id] === undefined) currentElo[p.id] = p.current_elo;
  });

  const startPoint: Record<string, number | string> = { label: "Start" };
  players.forEach((p) => {
    startPoint[p.name] = normalize(p.id, currentElo[p.id] ?? p.current_elo);
  });
  const data: Record<string, number | string>[] = [startPoint];

  // Group matches by date, preserving chronological order
  const dateOrder: string[] = [];
  const byDate: Record<string, EloHistory[]> = {};
  for (const h of sorted) {
    const date = new Date(h.created_at).toLocaleDateString(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    if (!byDate[date]) {
      byDate[date] = [];
      dateOrder.push(date);
    }
    byDate[date].push(h);
  }

  dateOrder.forEach((date) => {
    for (const h of byDate[date]) currentElo[h.player_id] = h.elo_after;
    const point: Record<string, number | string> = { label: date };
    players.forEach((p) => {
      point[p.name] = normalize(p.id, currentElo[p.id] ?? p.current_elo);
    });
    data.push(point);
  });
  return data;
}

export function Leaderboard({
  players,
  history,
  seasons,
  selectedSeason,
  onSeasonSelect,
  playerSeasonStats,
  onPlayerClick,
}: LeaderboardProps) {
  const { t } = useTranslation();
  const { myPlayerId } = useMe();
  const [view, setView] = useState<"table" | "bump" | "elo">("table");

  // null selectedSeason = All-Time view
  const isSeasonView = selectedSeason != null;

  // Build a map of season ELO per player for quick lookup
  const seasonStatsMap = new Map(
    (playerSeasonStats ?? []).map((s) => [s.player_id, s]),
  );

  // In season view: override current_elo with the season ELO and wins/losses with season values
  const effectivePlayers = players.map((p) => {
    if (isSeasonView && seasonStatsMap.has(p.id)) {
      const s = seasonStatsMap.get(p.id)!;
      return {
        ...p,
        current_elo: s.current_season_elo,
        wins: s.wins,
        losses: s.losses,
        matches_played: s.wins + s.losses,
      };
    }
    return p;
  });

  // In season view: filter history to the selected season only
  const effectiveHistory =
    isSeasonView && selectedSeason
      ? history.filter(
          (h) => (h as { season_id?: string }).season_id === selectedSeason.id,
        )
      : history;
  const { win: playerStreaks, lose: playerLoseStreaks } =
    computePlayerStreaks(effectiveHistory);

  const [sortBy, setSortBy] = useState<"elo" | "name" | "winrate">("elo");
  const [sortAsc, setSortAsc] = useState(false);
  const [show1500Sep, setShow1500Sep] = useState(true);
  // null = no explicit pick yet → follow the auto default, which is re-derived
  // per season. A click pins the choice for the rest of the session.
  const [rosterChoice, setRosterChoice] = useState<RosterFilter | null>(null);
  const [eloXAxis, setEloXAxis] = useState<"date" | "game">("date");
  const [hovered, setHovered] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    player: Player;
    snap: Snapshot;
  } | null>(null);
  const [svgWidth, setSvgWidth] = useState(0);
  const svgContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = svgContainerRef.current;
    if (!el) return;
    const measure = () => setSvgWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [view]);

  // In season view, scope the player list to that season's roster: anyone with a
  // per-season stats row (one is created for every player when the season starts)
  // or who appears in the season's history. This excludes players who first joined
  // in a later season - otherwise they'd chart with their all-time ELO across a
  // season they never played - while still showing the full roster of a freshly
  // created season that has no matches yet (so the "All" filter lists everyone).
  const seasonRosterIds = new Set<string>([
    ...(playerSeasonStats ?? []).map((s) => s.player_id),
    ...effectiveHistory.map((h) => h.player_id),
  ]);
  const scopedPlayers = isSeasonView
    ? effectivePlayers.filter((p) => seasonRosterIds.has(p.id))
    : effectivePlayers;

  // scopedPlayers already carries the season's own matches_played (see
  // effectivePlayers), so "3 games" means 3 games *this season*.
  const filterCounts = rosterCounts(scopedPlayers);
  const offeredFilters = rosterFiltersFor(isSeasonView);
  const rosterFilter = resolveRosterFilter(
    rosterChoice,
    filterCounts,
    offeredFilters,
  );
  // Under Ranked every row would carry the badge, so it only marks the players
  // who'd survive Ranked while a wider view mixes them with everyone else.
  const showRankedBadge = isSeasonView && rosterFilter !== "ranked";
  const rankedLabel = t("leaderboard.rankedBadge", { min: RANKED_MIN_GAMES });
  const visiblePlayers = filterRoster(scopedPlayers, rosterFilter);
  // Badges get their own narrow columns before the name rather than riding
  // after it, so they line up down the table whatever the name lengths. A
  // column only appears when some visible row has something to put in it.
  // Win and lose streaks share one: a current streak is one or the other.
  const showStreakColumn = visiblePlayers.some(
    (p) => playerStreaks.has(p.id) || playerLoseStreaks.has(p.id),
  );
  const columnCount = 4 + Number(showRankedBadge) + Number(showStreakColumn);

  const anyAtStartingElo = visiblePlayers.some((p) => p.current_elo === 1500);

  const winrateOf = (p: Player) => {
    const t = p.wins + p.losses;
    return t > 0 ? p.wins / t : 0;
  };

  // sortedPlayers is always ELO desc (winrate tiebreaker) - used for charts and color assignment
  const sortedPlayers = [...visiblePlayers].sort(
    (a, b) => b.current_elo - a.current_elo || winrateOf(b) - winrateOf(a),
  );

  // effectivePlayers/visiblePlayers carry season-overridden ELO/wins/losses for
  // in-table display. Consumers (PlayerDetail) expect the canonical all-time
  // player, so map back to the original by id before handing it off - otherwise
  // PlayerDetail's All-Time view would show the season's numbers.
  const handlePlayerClick = onPlayerClick
    ? (p: Player) =>
        onPlayerClick(players.find((orig) => orig.id === p.id) ?? p)
    : undefined;

  const handleSort = (key: "elo" | "name" | "winrate") => {
    if (sortBy === key) setSortAsc((a) => !a);
    else {
      setSortBy(key);
      setSortAsc(false);
    }
  };

  const tableRows = [...sortedPlayers].sort((a, b) => {
    let diff = 0;
    if (sortBy === "elo")
      diff = b.current_elo - a.current_elo || winrateOf(b) - winrateOf(a);
    else if (sortBy === "name") diff = a.name.localeCompare(b.name);
    else diff = winrateOf(b) - winrateOf(a);
    return sortAsc ? -diff : diff;
  });
  // Pictures only take room once someone has one; viewers never get any, so
  // their board is unchanged (#148).
  const showAvatars = tableRows.some((p) => p.avatar_path);
  const snapshots = buildSnapshots(
    visiblePlayers,
    effectiveHistory,
    isSeasonView,
  );
  const eloData = buildEloProgressionData(
    visiblePlayers,
    effectiveHistory,
    isSeasonView,
  );
  const eloDateData = buildEloProgressionDataByDate(
    visiblePlayers,
    effectiveHistory,
    isSeasonView,
    DATE_LOCALE,
  );

  // Season background ranges for the all-time ELO chart
  const seasonGameRanges = useMemo(() => {
    if (isSeasonView || (seasons ?? []).length <= 1) return [];
    const sorted = [...history]
      .filter((h) => h.match_id)
      .sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );
    const matchOrder: string[] = [];
    const seen = new Set<string>();
    const matchSeason: Record<string, string> = {};
    for (const h of sorted) {
      if (h.match_id && !seen.has(h.match_id)) {
        seen.add(h.match_id);
        matchOrder.push(h.match_id);
        matchSeason[h.match_id] = h.season_id ?? "";
      }
    }
    const ranges: { seasonId: string; x1: string; x2: string }[] = [];
    let cur: { seasonId: string; x1: string; x2: string } | null = null;
    matchOrder.forEach((matchId, idx) => {
      const sid = matchSeason[matchId];
      const label = `M${idx + 1}`;
      if (!cur || cur.seasonId !== sid) {
        if (cur) ranges.push(cur);
        cur = { seasonId: sid, x1: label, x2: label };
      } else {
        cur.x2 = label;
      }
    });
    if (cur) ranges.push(cur);
    return ranges;
  }, [history, seasons, isSeasonView]);

  const seasonDateRanges = useMemo(() => {
    if (isSeasonView || (seasons ?? []).length <= 1) return [];
    const sorted = [...history]
      .filter((h) => h.match_id)
      .sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );
    const dateOrder: string[] = [];
    const seenDates = new Set<string>();
    const dateSeason: Record<string, string> = {};
    for (const h of sorted) {
      const date = new Date(h.created_at).toLocaleDateString(DATE_LOCALE, {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      if (!seenDates.has(date)) {
        seenDates.add(date);
        dateOrder.push(date);
      }
      dateSeason[date] = h.season_id ?? "";
    }
    const ranges: { seasonId: string; x1: string; x2: string }[] = [];
    let cur: { seasonId: string; x1: string; x2: string } | null = null;
    dateOrder.forEach((date) => {
      const sid = dateSeason[date];
      if (!cur || cur.seasonId !== sid) {
        if (cur) ranges.push(cur);
        cur = { seasonId: sid, x1: date, x2: date };
      } else {
        cur.x2 = date;
      }
    });
    if (cur) ranges.push(cur);
    return ranges;
  }, [history, seasons, isSeasonView]);
  const matchIndices = [...new Set(snapshots.map((s) => s.match_index))].sort(
    (a, b) => a - b,
  );
  const nPlayers =
    snapshots.length > 0
      ? Math.max(...snapshots.map((s) => s.rank))
      : visiblePlayers.length;

  // Responsive padding: smaller right pad on mobile (no name labels, just dots)
  const isMobile = svgWidth > 0 && svgWidth < 480;
  const PAD = {
    top: isMobile ? 32 : 44,
    right: isMobile ? 16 : 110,
    bottom: isMobile ? 32 : 44,
    left: isMobile ? 28 : 44,
  };

  const chartH = Math.max(
    isMobile ? 220 : 280,
    nPlayers * (isMobile ? 44 : 56),
  );
  const innerW = Math.max(10, (svgWidth || 600) - PAD.left - PAD.right);
  const innerH = chartH - PAD.top - PAD.bottom;

  const matchFirst = matchIndices[0] ?? 0;
  const matchLast = matchIndices.at(-1) ?? 1;
  const padLeft = PAD.left;
  const padTop = PAD.top;

  const xScale = useCallback(
    (m: number) =>
      padLeft + ((m - matchFirst) / (matchLast - matchFirst || 1)) * innerW,
    [matchFirst, matchLast, innerW, padLeft],
  );
  const yScale = useCallback(
    (rank: number) => padTop + ((rank - 1) / (nPlayers - 1 || 1)) * innerH,
    [nPlayers, innerH, padTop],
  );

  if (players.length === 0) {
    return (
      <div className="card">
        <h2>{t("leaderboard.title")}</h2>
        <p className="text-center text-text-light py-8">
          {t("leaderboard.empty")}
        </p>
      </div>
    );
  }

  return (
    <div
      className={`card leaderboard-card${view !== "table" ? " lb-expanded" : ""}`}
    >
      {/* ── Header ── */}
      <div className="flex items-center justify-between mb-6 flex-wrap gap-2">
        <h2 className="m-0">{t("leaderboard.title")}</h2>
        {/* ml-auto, not just the parent's justify-between: with four control
            groups these wrap onto their own line on a narrower card, and a lone
            item on a line has nothing to sit "between", so it would fall flush
            left under the heading. justify-end keeps the groups right-packed
            once they wrap among themselves. */}
        <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
          {(seasons ?? []).length > 0 && (
            <select
              className="season-select"
              value={selectedSeason?.id ?? "alltime"}
              onChange={(e) => {
                if (e.target.value === "alltime") {
                  onSeasonSelect?.(null);
                } else {
                  const s =
                    (seasons ?? []).find((s) => s.id === e.target.value) ??
                    null;
                  onSeasonSelect?.(s);
                }
              }}
            >
              <option value="alltime">{t("leaderboard.allTime")}</option>
              {(seasons ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  S{s.number} · {s.name}
                  {s.is_active ? " ★" : ""}
                </option>
              ))}
            </select>
          )}
          {!anyAtStartingElo && (
            <div className="lb-toggle">
              <button
                className={`lb-toggle-btn${show1500Sep ? " active" : ""}`}
                onClick={() => setShow1500Sep((v) => !v)}
              >
                {t("leaderboard.startingEloLine")}
              </button>
            </div>
          )}
          {/* Rendered even when there's no choice (all-time), locked on the one
              view it offers, so the header holds still across the switch. */}
          <div className="lb-toggle" title={t("leaderboard.roster.label")}>
            {ROSTER_FILTERS.map((f) => {
              const locked = offeredFilters.length < 2;
              const available =
                offeredFilters.includes(f) &&
                isFilterAvailable(f, filterCounts);
              return (
                <button
                  key={f}
                  className={`lb-toggle-btn${rosterFilter === f ? " active" : ""}`}
                  onClick={() => setRosterChoice(f)}
                  disabled={locked || !available}
                  title={
                    locked
                      ? t("leaderboard.roster.seasonOnlyHint")
                      : available
                        ? t(`leaderboard.roster.${f}Hint`, {
                            min: RANKED_MIN_GAMES,
                          })
                        : t("leaderboard.roster.emptyHint")
                  }
                >
                  {t(`leaderboard.roster.${f}`)}
                </button>
              );
            })}
          </div>
          <div className="lb-toggle">
            <button
              className={`lb-toggle-btn${view === "table" ? " active" : ""}`}
              onClick={() => setView("table")}
            >
              <TableIcon /> {t("leaderboard.table")}
            </button>
            <button
              className={`lb-toggle-btn${view === "elo" ? " active" : ""}`}
              onClick={() => setView("elo")}
              disabled={eloData.length === 0}
              title={
                eloData.length === 0
                  ? t("leaderboard.noMatchHistory")
                  : undefined
              }
            >
              <EloIcon /> {t("leaderboard.eloChart")}
            </button>
            <button
              className={`lb-toggle-btn${view === "bump" ? " active" : ""}`}
              onClick={() => setView("bump")}
              disabled={snapshots.length === 0}
              title={
                snapshots.length === 0
                  ? t("leaderboard.noMatchHistory")
                  : undefined
              }
            >
              <BumpIcon /> {t("leaderboard.bumpChart")}
            </button>
          </div>
        </div>
      </div>

      {/* ── TABLE VIEW - identical to your original ── */}
      {view === "table" && (
        <table className="leaderboard-table">
          <thead>
            <tr>
              <th>{t("leaderboard.rank")}</th>
              {showRankedBadge && (
                <th className="badge-col ranked-col" aria-label={rankedLabel} />
              )}
              {showStreakColumn && (
                <th
                  className="badge-col streak-col"
                  aria-label={t("leaderboard.streakColumn")}
                />
              )}
              <th
                style={{ cursor: "pointer" }}
                onClick={() => handleSort("name")}
              >
                {t("leaderboard.name")}{" "}
                {sortBy === "name" && (sortAsc ? "▴" : "▾")}
              </th>
              <th
                style={{ cursor: "pointer" }}
                onClick={() => handleSort("elo")}
              >
                {t("leaderboard.elo")}{" "}
                {sortBy === "elo" && (sortAsc ? "▴" : "▾")}
              </th>
              <th
                className="winrate"
                style={{ cursor: "pointer" }}
                onClick={() => handleSort("winrate")}
              >
                {t("leaderboard.winrate")}{" "}
                {sortBy === "winrate" && (sortAsc ? "▴" : "▾")}
              </th>
            </tr>
          </thead>
          <tbody>
            {(() => {
              const show1500Line =
                show1500Sep && sortBy === "elo" && !anyAtStartingElo;
              return tableRows.flatMap((player, idx) => {
                const total = player.wins + player.losses;
                const winrate =
                  total > 0 ? ((player.wins / total) * 100).toFixed(1) : "0";
                const rank =
                  sortedPlayers.findIndex((p) => p.id === player.id) + 1;
                const playerCount = sortedPlayers.length;
                const band = playerCount >= 10 ? 5 : playerCount >= 6 ? 2 : 1;
                const rowClass =
                  rank <= band
                    ? "row-top"
                    : rank > playerCount - band
                      ? "row-bottom"
                      : "";
                const row = (
                  <tr
                    key={player.id}
                    onClick={() => handlePlayerClick?.(player)}
                    className={`clickable-row${rowClass ? ` ${rowClass}` : ""}${
                      player.id === myPlayerId ? " row-me" : ""
                    }`}
                  >
                    <td className="rank">#{rank}</td>
                    {showRankedBadge && (
                      <td className="badge-col ranked-col">
                        {isRanked(player) && (
                          <span
                            className="streak-badge ranked"
                            title={rankedLabel}
                          >
                            🏅
                          </span>
                        )}
                      </td>
                    )}
                    {showStreakColumn && (
                      <td className="badge-col streak-col">
                        {playerStreaks.get(player.id) && (
                          <span
                            className="streak-badge"
                            title={t("leaderboard.winstreak")}
                          >
                            🔥{playerStreaks.get(player.id)}
                          </span>
                        )}
                        {playerLoseStreaks.get(player.id) && (
                          <span
                            className="streak-badge lose"
                            title={t("leaderboard.losestreak")}
                          >
                            🥶{playerLoseStreaks.get(player.id)}
                          </span>
                        )}
                      </td>
                    )}
                    <td className="name">
                      {showAvatars ? (
                        <span className="name-with-avatar">
                          <Avatar
                            name={player.name}
                            path={player.avatar_path}
                            seed={player.id}
                            size={1.75}
                          />
                          {player.name}
                        </span>
                      ) : (
                        player.name
                      )}
                    </td>
                    <td className="elo">{player.current_elo}</td>
                    <td className="winrate">{winrate}%</td>
                  </tr>
                );
                const next = tableRows[idx + 1];
                const insertLine =
                  show1500Line &&
                  next &&
                  ((player.current_elo > 1500 && next.current_elo < 1500) ||
                    (player.current_elo < 1500 && next.current_elo > 1500));
                return insertLine
                  ? [
                      row,
                      <tr key="sep-1500" className="elo-1500-sep">
                        <td colSpan={columnCount} />
                      </tr>,
                    ]
                  : [row];
              });
            })()}
          </tbody>
        </table>
      )}

      {/* ── BUMP CHART VIEW ── */}
      {view === "bump" && (
        <div className="bump-chart-wrap">
          {/* Legend - wraps naturally on small screens */}
          <div className="bump-legend">
            {sortedPlayers.map((p, i) => (
              <button
                key={p.id}
                className="bump-legend-btn"
                style={{
                  opacity: hovered && hovered !== p.id ? 0.28 : 1,
                  borderColor:
                    hovered === p.id
                      ? playerColor(i, sortedPlayers.length)
                      : undefined,
                }}
                onMouseEnter={() => setHovered(p.id)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => handlePlayerClick?.(p)}
              >
                <span
                  className="bump-legend-dot"
                  style={{ background: playerColor(i, sortedPlayers.length) }}
                />
                {p.name}
              </button>
            ))}
          </div>

          {/* SVG container - fills full card width */}
          <div ref={svgContainerRef} className="bump-svg-container">
            {svgWidth > 0 && (
              <svg
                width={svgWidth}
                height={chartH}
                style={{ display: "block" }}
                onMouseLeave={() => {
                  setHovered(null);
                  setTooltip(null);
                }}
              >
                {/* Rank grid lines + left labels */}
                {Array.from({ length: nPlayers }, (_, i) => (
                  <g key={i}>
                    <line
                      x1={PAD.left}
                      x2={svgWidth - PAD.right}
                      y1={yScale(i + 1)}
                      y2={yScale(i + 1)}
                      stroke="var(--bump-grid)"
                      strokeWidth={1}
                    />
                    <text
                      x={PAD.left - 6}
                      y={yScale(i + 1)}
                      className="bump-axis-label"
                      textAnchor="end"
                      dominantBaseline="middle"
                    >
                      #{i + 1}
                    </text>
                  </g>
                ))}

                {/* X-axis match labels - fewer on mobile */}
                {matchIndices
                  .filter((_, i) => {
                    const maxLabels = isMobile ? 5 : 10;
                    return (
                      i %
                        Math.max(
                          1,
                          Math.ceil(matchIndices.length / maxLabels),
                        ) ===
                        0 || i === matchIndices.length - 1
                    );
                  })
                  .map((m) => (
                    <text
                      key={m}
                      x={xScale(m)}
                      y={chartH - 8}
                      className="bump-axis-label"
                      textAnchor="middle"
                    >
                      M{m + 1}
                    </text>
                  ))}

                {/* Paths */}
                {sortedPlayers.map((player, i) => {
                  const color = playerColor(i, sortedPlayers.length);
                  const dimmed = hovered && hovered !== player.id;
                  const active = hovered === player.id;
                  const d = buildPath(
                    player.id,
                    matchIndices,
                    snapshots,
                    xScale,
                    yScale,
                  );
                  if (!d) return null;
                  return (
                    <path
                      key={player.id}
                      d={d}
                      fill="none"
                      stroke={color}
                      strokeWidth={active ? 3.5 : isMobile ? 1.5 : 2}
                      strokeOpacity={dimmed ? 0.07 : active ? 1 : 0.5}
                      strokeLinecap="round"
                      style={{
                        transition: "stroke-opacity 0.2s, stroke-width 0.15s",
                        cursor: "pointer",
                      }}
                      onMouseEnter={() => setHovered(player.id)}
                    />
                  );
                })}

                {/* Dots - smaller on mobile */}
                {sortedPlayers.map((player, i) => {
                  const color = playerColor(i, sortedPlayers.length);
                  const dimmed = hovered && hovered !== player.id;
                  const active = hovered === player.id;
                  return matchIndices.map((m) => {
                    const snap = snapshots.find(
                      (s) => s.player_id === player.id && s.match_index === m,
                    );
                    if (!snap) return null;
                    const baseR = isMobile ? 2.5 : 3.5;
                    return (
                      <circle
                        key={`${player.id}-${m}`}
                        cx={xScale(snap.match_index)}
                        cy={yScale(snap.rank)}
                        r={active ? baseR + 2 : baseR}
                        fill={color}
                        fillOpacity={dimmed ? 0.06 : active ? 1 : 0.65}
                        style={{
                          cursor: "pointer",
                          transition: "r 0.15s, fill-opacity 0.2s",
                        }}
                        onMouseEnter={() => {
                          setHovered(player.id);
                          setTooltip({
                            x: xScale(snap.match_index),
                            y: yScale(snap.rank),
                            player,
                            snap,
                          });
                        }}
                        onMouseLeave={() => {
                          setHovered(null);
                          setTooltip(null);
                        }}
                      />
                    );
                  });
                })}

                {/* Right-side name labels - hidden on mobile (legend covers it) */}
                {!isMobile &&
                  sortedPlayers.map((player, i) => {
                    const last = matchIndices.at(-1);
                    const snap = snapshots.find(
                      (s) =>
                        s.player_id === player.id && s.match_index === last,
                    );
                    if (!snap) return null;
                    const color = playerColor(i, sortedPlayers.length);
                    const dimmed = hovered && hovered !== player.id;
                    return (
                      <text
                        key={player.id}
                        x={svgWidth - PAD.right + 8}
                        y={yScale(snap.rank)}
                        fill={color}
                        fontSize={12}
                        fontWeight={hovered === player.id ? 800 : 500}
                        dominantBaseline="middle"
                        fillOpacity={dimmed ? 0.18 : 1}
                        style={{
                          transition: "fill-opacity 0.2s",
                          cursor: "pointer",
                        }}
                        onClick={() => handlePlayerClick?.(player)}
                      >
                        {player.name}
                      </text>
                    );
                  })}

                {/* Tooltip - flips left if near right edge, up if near bottom */}
                {tooltip &&
                  (() => {
                    const pi = sortedPlayers.findIndex(
                      (p) => p.id === tooltip.player.id,
                    );
                    const color = playerColor(pi, sortedPlayers.length);
                    const tipW = 148,
                      tipH = 50;
                    const tx =
                      tooltip.x + 12 + tipW > svgWidth
                        ? tooltip.x - tipW - 12
                        : tooltip.x + 12;
                    const ty =
                      tooltip.y - tipH - 8 < 0
                        ? tooltip.y + 8
                        : tooltip.y - tipH - 8;
                    return (
                      <g style={{ pointerEvents: "none" }}>
                        <rect
                          x={tx}
                          y={ty}
                          width={tipW}
                          height={tipH}
                          rx={7}
                          fill="var(--tooltip-bg)"
                          stroke={color}
                          strokeWidth={1}
                          strokeOpacity={0.6}
                          style={{
                            filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.12))",
                          }}
                        />
                        <text
                          x={tx + 10}
                          y={ty + 17}
                          fill={color}
                          fontSize={12}
                          fontWeight={700}
                        >
                          {tooltip.player.name}
                        </text>
                        <text
                          x={tx + 10}
                          y={ty + 34}
                          fill="var(--tooltip-sub)"
                          fontSize={11}
                        >
                          {t("leaderboard.tooltipStats", {
                            elo: tooltip.snap.elo,
                            rank: tooltip.snap.rank,
                            match: tooltip.snap.match_index + 1,
                          })}
                        </text>
                      </g>
                    );
                  })()}
              </svg>
            )}
          </div>

          <p className="bump-hint">
            {isMobile
              ? t("leaderboard.hintTapLine")
              : t("leaderboard.hintBump")}
          </p>
        </div>
      )}
      {/* ── ELO PROGRESSION CHART VIEW ── */}
      {view === "elo" && (
        <div className="bump-chart-wrap">
          <div
            className="lb-toggle"
            style={{ width: "fit-content", marginBottom: "12px" }}
          >
            <button
              className={`lb-toggle-btn${eloXAxis === "date" ? " active" : ""}`}
              onClick={() => setEloXAxis("date")}
            >
              {t("leaderboard.perDate")}
            </button>
            <button
              className={`lb-toggle-btn${eloXAxis === "game" ? " active" : ""}`}
              onClick={() => setEloXAxis("game")}
            >
              {t("leaderboard.perGame")}
            </button>
          </div>
          <div className="bump-legend">
            {sortedPlayers.map((p, i) => (
              <button
                key={p.id}
                className="bump-legend-btn"
                style={{
                  opacity: hovered && hovered !== p.id ? 0.28 : 1,
                  borderColor:
                    hovered === p.id
                      ? playerColor(i, sortedPlayers.length)
                      : undefined,
                }}
                onMouseEnter={() => setHovered(p.id)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => handlePlayerClick?.(p)}
              >
                <span
                  className="bump-legend-dot"
                  style={{ background: playerColor(i, sortedPlayers.length) }}
                />
                {p.name}
              </button>
            ))}
          </div>

          <div
            style={{
              width: "100%",
              height: Math.max(320, nPlayers * 48),
            }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={eloXAxis === "date" ? eloDateData : eloData}
                margin={{ top: 12, right: 110, bottom: 8, left: 8 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--bump-grid)"
                />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11 }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  domain={["auto", "auto"]}
                  tick={{ fontSize: 11 }}
                  width={48}
                />
                <Tooltip
                  contentStyle={{ fontSize: 12 }}
                  itemSorter={(item) => -(item.value as number)}
                />
                {(eloXAxis === "date"
                  ? seasonDateRanges
                  : seasonGameRanges
                ).map((range, i) => {
                  const season = (seasons ?? []).find(
                    (s) => s.id === range.seasonId,
                  );
                  return (
                    <ReferenceArea
                      key={range.seasonId}
                      x1={range.x1}
                      x2={range.x2}
                      fill={`hsl(${(i * 137) % 360}, 55%, 55%)`}
                      fillOpacity={0.08}
                      label={
                        season
                          ? {
                              value: `S${season.number} · ${season.name}`,
                              position: "insideTopLeft",
                              fontSize: 10,
                              fill: `hsl(${(i * 137) % 360}, 45%, 65%)`,
                            }
                          : undefined
                      }
                    />
                  );
                })}
                <ReferenceLine
                  y={1500}
                  stroke="#aaa"
                  strokeDasharray="4 4"
                  label={{
                    value: "1500",
                    position: "insideBottomRight",
                    fontSize: 10,
                    fill: "#aaa",
                  }}
                />
                {sortedPlayers.map((p, i) => {
                  const color = playerColor(i, sortedPlayers.length);
                  const dimmed = !!(hovered && hovered !== p.id);
                  return (
                    <Line
                      key={p.id}
                      type="monotone"
                      dataKey={p.name}
                      stroke={color}
                      strokeWidth={hovered === p.id ? 3 : 1.5}
                      strokeOpacity={dimmed ? 0.12 : 1}
                      dot={false}
                      activeDot={{ r: 4 }}
                      label={
                        <EloLineLabel
                          dataLength={
                            eloXAxis === "date"
                              ? eloDateData.length
                              : eloData.length
                          }
                          playerName={p.name}
                          color={color}
                          dimmed={dimmed}
                        />
                      }
                      onMouseEnter={() => setHovered(p.id)}
                      onMouseLeave={() => setHovered(null)}
                    />
                  );
                })}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <p className="bump-hint">
            {isMobile ? t("leaderboard.hintTapLine") : t("leaderboard.hintElo")}
          </p>
        </div>
      )}
    </div>
  );
}

function TableIcon() {
  return (
    <svg width={13} height={13} viewBox="0 0 16 16" fill="currentColor">
      <rect x="1" y="2" width="14" height="2.5" rx="1" />
      <rect x="1" y="6.5" width="14" height="2.5" rx="1" />
      <rect x="1" y="11" width="14" height="2.5" rx="1" />
    </svg>
  );
}

interface EloLineLabelProps {
  x?: number;
  y?: number;
  index?: number;
  dataLength: number;
  playerName: string;
  color: string;
  dimmed: boolean;
}

function EloLineLabel({
  x = 0,
  y = 0,
  index = 0,
  dataLength,
  playerName,
  color,
  dimmed,
}: EloLineLabelProps) {
  if (index !== dataLength - 1) return null;
  return (
    <text
      x={x + 8}
      y={y}
      fill={color}
      fontSize={12}
      fontWeight={500}
      dominantBaseline="middle"
      fillOpacity={dimmed ? 0.18 : 1}
      style={{ transition: "fill-opacity 0.2s" }}
    >
      {playerName}
    </text>
  );
}

function EloIcon() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
    >
      <polyline points="1,13 5,8 9,10 13,4" />
      <line x1="1" y1="13" x2="15" y2="13" strokeWidth={1} />
    </svg>
  );
}

function BumpIcon() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
    >
      <polyline points="1,13 4,6 8,10 12,3 15,5" />
    </svg>
  );
}
