import type { Match } from "./supabase";

/**
 * Player and season filters for the Timeline and Match History (#107, #95).
 *
 * Several picked players narrow, they don't widen: a match is shown only if
 * **all** of them played in it. That is what makes the filter answer the
 * questions people actually ask ("every game Anna and Ben played", "Anna vs
 * Carla") - with "any of them" a second pick would only ever add noise. A 2v2
 * match holds four players, so a fifth pick could match nothing; the picker
 * stops at `MAX_FILTER_PLAYERS`.
 *
 * No DB calls.
 */
export const MAX_FILTER_PLAYERS = 4;

export function matchPlayerIds(match: Match): string[] {
  return [
    match.team_a_player_1_id,
    match.team_a_player_2_id,
    match.team_b_player_1_id,
    match.team_b_player_2_id,
  ];
}

/** True when every one of `playerIds` played in `match`; no ids → true. */
export function matchHasPlayers(match: Match, playerIds: readonly string[]): boolean {
  if (playerIds.length === 0) return true;
  const inMatch = matchPlayerIds(match);
  return playerIds.every((id) => inMatch.includes(id));
}

/**
 * Matches with all `playerIds` in them, in season `seasonId` (null = every
 * season). Keeps the input order.
 */
export function filterMatches(
  matches: readonly Match[],
  playerIds: readonly string[],
  seasonId: string | null = null,
): Match[] {
  return matches.filter(
    (m) =>
      (seasonId === null || m.season_id === seasonId) &&
      matchHasPlayers(m, playerIds),
  );
}
