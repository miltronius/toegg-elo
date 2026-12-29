/**
 * Deleted players (#145). An admin deletes a player who has matches by flagging
 * them: the row stays, with `deleted_at`, because their matches are also three
 * other players' results. So they still show wherever the app looks back
 * (history, past seasons, award results, teams), and drop out wherever it
 * offers someone for something new.
 *
 * Pure helpers only - no DB calls, no React.
 */
import type { Player } from "./supabase";
import { addDays, startOfDay } from "./calendar";
import { parseSwissDateTime } from "./swissDate";

type Deletable = Pick<Player, "deleted_at">;

export const isDeleted = (player: Deletable): boolean => player.deleted_at !== null;

export const activePlayers = <T extends Deletable>(players: T[]): T[] =>
  players.filter((p) => !isDeleted(p));

/** Whether the player had been deleted by that moment - where their graph lines end. */
export const isGoneBy = (player: Deletable, iso: string): boolean =>
  player.deleted_at !== null && Date.parse(player.deleted_at) <= Date.parse(iso);

export type DeletionDate =
  | { kind: "ok"; iso: string }
  | { kind: "invalid" }
  | { kind: "future" }
  | { kind: "before_last_game" };

/**
 * A deletion date typed as `dd.mm.yyyy`. It covers the whole day, so that day's
 * matches are still drawn - up to now if the day is today. Not before the
 * player's last game: their line would end before results that do count.
 * Mirrored by set_player_deletion_date.
 */
export function parseDeletionDate(
  text: string,
  nowMs: number,
  lastGameAt?: string,
): DeletionDate {
  const parsed = parseSwissDateTime(text);
  if (parsed.kind !== "ok") return { kind: "invalid" };
  const day = new Date(parsed.iso);
  if (day.getTime() > nowMs) return { kind: "future" };
  const end = Math.min(day.setHours(23, 59, 59, 999), nowMs);
  if (lastGameAt && end < Date.parse(lastGameAt)) return { kind: "before_last_game" };
  return { kind: "ok", iso: new Date(end).toISOString() };
}

/** The day after a player's last game, or today if that hasn't come yet. */
export function dayAfterLastGame(lastGameAt: string, nowMs: number): Date {
  const next = addDays(new Date(lastGameAt), 1);
  return next.getTime() > nowMs ? startOfDay(new Date(nowMs)) : next;
}

/**
 * Season standings without the deleted players, for deciding who can be
 * nominated. Never for what a vote is worth: one they already have still counts.
 */
export function statsOfActivePlayers<T extends { player_id: string }>(
  stats: T[],
  players: Pick<Player, "id" | "deleted_at">[],
): T[] {
  const gone = new Set(players.filter(isDeleted).map((p) => p.id));
  return stats.filter((s) => !gone.has(s.player_id));
}
