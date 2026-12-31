/**
 * The data behind the Leaderboard's graphs: every player's rank and Elo after
 * each match (or each day). A player keeps their last Elo through the matches
 * they sit out. On the Elo graphs a line starts just before the player's first
 * match and ends at their deletion date, if they were deleted.
 *
 * Pure helpers only - no DB calls, no React.
 */
import type { EloHistory, Player } from "./supabase";
import { didLose, didWin } from "./eloHistory";
import { isGoneBy } from "./deletedPlayers";

/** History oldest first. Each date is parsed once, not in every comparison. */
function chronological(history: EloHistory[]): EloHistory[] {
  return history
    .map((h) => ({ h, at: Date.parse(h.created_at) }))
    .sort((a, b) => a.at - b.at)
    .map(({ h }) => h);
}

export interface Snapshot {
  player_id: string;
  elo: number;
  rank: number;
  match_index: number;
}

/**
 * Every player's rank after each match, among the players who have played by
 * then: a player enters the rank graph at their first match and leaves it when
 * they're deleted.
 */
export function buildSnapshots(
  players: Player[],
  history: EloHistory[],
  isSeasonView = false,
): Snapshot[] {
  if (!history.length) return [];
  const sorted = chronological(history);
  const matches: EloHistory[][] = [];
  const byMatch = new Map<string, EloHistory[]>();
  for (const h of sorted) {
    const key = String(h.match_id);
    let rows = byMatch.get(key);
    if (!rows) {
      rows = [];
      byMatch.set(key, rows);
      matches.push(rows);
    }
    rows.push(h);
  }

  // Season view: elo_history always stores all-time values, so each player is
  // moved to start at 1500: season Elo = 1500 + (all-time - season start).
  const startElo: Record<string, number> = {};
  for (const h of sorted) startElo[h.player_id] ??= h.elo_before;
  const currentElo: Record<string, number> = {};
  const wins: Record<string, number> = {};
  const losses: Record<string, number> = {};
  const winrateOf = (id: string) => {
    const t = (wins[id] ?? 0) + (losses[id] ?? 0);
    return t > 0 ? (wins[id] ?? 0) / t : 0;
  };

  const snapshots: Snapshot[] = [];
  matches.forEach((rows, matchIdx) => {
    for (const h of rows) {
      currentElo[h.player_id] = h.elo_after;
      if (didWin(h)) wins[h.player_id] = (wins[h.player_id] ?? 0) + 1;
      else if (didLose(h)) losses[h.player_id] = (losses[h.player_id] ?? 0) + 1;
    }
    const at = rows[0].created_at;
    players
      .filter((p) => currentElo[p.id] !== undefined && !isGoneBy(p, at))
      .map((p) => ({
        id: p.id,
        elo: isSeasonView
          ? 1500 + currentElo[p.id] - startElo[p.id]
          : currentElo[p.id],
      }))
      .sort((a, b) => b.elo - a.elo || winrateOf(b.id) - winrateOf(a.id))
      .forEach(({ id, elo }, i) =>
        snapshots.push({ player_id: id, elo, rank: i + 1, match_index: matchIdx }),
      );
  });
  return snapshots;
}

/** One step along a graph's x-axis: a match, a day, or a day something else happened. */
interface Column {
  label: string;
  /** The moment who's been deleted is judged by. */
  at: string;
  rows: EloHistory[];
}


/**
 * Every player's Elo at the start and after each column. A line starts at the
 * point just before the player's first match, at their starting Elo, and ends
 * when they're deleted; in between, their last Elo is carried along.
 */
function eloLines(
  players: Player[],
  sorted: EloHistory[],
  columns: Column[],
  isSeasonView: boolean,
): Record<string, number | string>[] {
  // Season view: elo_history always stores all-time values, so each player's
  // line is moved to start at 1500: season Elo = 1500 + (all-time - season start).
  const startElo: Record<string, number> = {};
  for (const h of sorted) startElo[h.player_id] ??= h.elo_before;
  const currentElo = { ...startElo };
  const normalize = (id: string) =>
    isSeasonView ? 1500 + currentElo[id] - startElo[id] : currentElo[id];

  const firstColumn = new Map<string, number>();
  columns.forEach((column, i) => {
    for (const h of column.rows) if (!firstColumn.has(h.player_id)) firstColumn.set(h.player_id, i);
  });

  // Point i comes after column i - 1, and is the one before column i.
  const point = (label: string, at: string, i: number) => {
    const values: Record<string, number | string> = { label };
    for (const p of players) {
      const first = firstColumn.get(p.id);
      if (first === undefined || i < first || isGoneBy(p, at)) continue;
      values[p.name] = normalize(p.id);
    }
    return values;
  };
  const data = [point("Start", columns[0].at, 0)];
  columns.forEach((column, i) => {
    for (const h of column.rows) currentElo[h.player_id] = h.elo_after;
    data.push(point(column.label, column.at, i + 1));
  });
  return data;
}

/** The Elo graph per game: a point after every match. */
export function buildEloProgressionData(
  players: Player[],
  history: EloHistory[],
  isSeasonView = false,
): Record<string, number | string>[] {
  if (!history.length) return [];
  const sorted = chronological(history);
  const columns: Column[] = [];
  const byMatch = new Map<string, Column>();
  for (const h of sorted) {
    const key = String(h.match_id);
    let column = byMatch.get(key);
    if (!column) {
      column = { label: `M${columns.length + 1}`, at: h.created_at, rows: [] };
      byMatch.set(key, column);
      columns.push(column);
    }
    column.rows.push(h);
  }
  return eloLines(players, sorted, columns, isSeasonView);
}

/**
 * The Elo graph per day. A deleted player's deletion day gets a point of its
 * own, where their line ends. A deletion after the last match also brings the
 * end of the scope (`scopeEnd`: when the season ended, null = now) along - or
 * every line would end on the same last day and the deletion wouldn't show.
 */
export function buildEloProgressionDataByDate(
  players: Player[],
  history: EloHistory[],
  isSeasonView = false,
  locale = "en",
  scopeEnd?: string | null,
): Record<string, number | string>[] {
  if (!history.length) return [];
  const sorted = chronological(history);
  // One formatter for every row: toLocaleDateString builds a new one per call,
  // which made this the slowest part of the Leaderboard.
  const dayFormat = new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const dayOf = (iso: string) => dayFormat.format(new Date(iso));

  // A day is judged by its first match, so the day someone was deleted on still
  // counts if they were there when it began.
  const columns: Column[] = [];
  const byDay = new Map<string, Column>();
  for (const h of sorted) {
    const label = dayOf(h.created_at);
    let column = byDay.get(label);
    if (!column) {
      column = { label, at: h.created_at, rows: [] };
      byDay.set(label, column);
      columns.push(column);
    }
    column.rows.push(h);
  }

  const first = Date.parse(sorted[0].created_at);
  const last = Date.parse(sorted[sorted.length - 1].created_at);
  const scopeEndsAt = scopeEnd === null ? new Date().toISOString() : scopeEnd;
  const end = scopeEndsAt ? Date.parse(scopeEndsAt) : Infinity;
  const played = new Set(sorted.map((h) => h.player_id));
  let afterLast = false;
  for (const p of players) {
    if (!p.deleted_at || !played.has(p.id)) continue;
    const at = Date.parse(p.deleted_at);
    const label = dayOf(p.deleted_at);
    if (at <= first || at > end || byDay.has(label)) continue;
    // A moment before the deletion, so the line reaches this point.
    const column = { label, at: new Date(at - 1).toISOString(), rows: [] };
    byDay.set(label, column);
    columns.push(column);
    afterLast ||= at > last;
  }
  if (afterLast && scopeEndsAt && !byDay.has(dayOf(scopeEndsAt))) {
    columns.push({ label: dayOf(scopeEndsAt), at: scopeEndsAt, rows: [] });
  }
  columns.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return eloLines(players, sorted, columns, isSeasonView);
}

/** The last point a player has a value at - where their name label goes. -1 without one. */
export function lastPointIndex(
  data: Record<string, number | string>[],
  playerName: string,
): number {
  for (let i = data.length - 1; i >= 0; i--) {
    if (data[i][playerName] !== undefined) return i;
  }
  return -1;
}
