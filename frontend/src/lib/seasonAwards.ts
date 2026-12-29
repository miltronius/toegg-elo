/**
 * Season Awards voting (#121): which awards exist, when a season's ballot is
 * open, and who may be nominated. The tally and winners are #122.
 *
 * The server enforces all of this in cast_award_vote
 * (20260930_season_award_voting.sql); everything here mirrors it so the ballot
 * never offers a pick the server would refuse. Change both together.
 *
 * Every decision is a pure function of `(data, now)`: a window opening changes
 * nothing in the database, so no realtime event ever announces it.
 *
 * Pure helpers only - no DB calls, no React.
 */
import { parseSwissDateTime, type ParsedMoment } from "./swissDate";
import type { Me } from "./playerLinking";
import { comparePlayerNames, type NamedPlayer } from "./playerSearch";
import { RANKED_MIN_GAMES } from "./rosterFilter";
import type { PlayerSeasonStats, Season } from "./supabase";

/** Voting opens this long before a season's planned end (SQL: 168 hours). */
export const AWARD_VOTING_LEAD_DAYS = 7;
/** ...and closes this long after the next season starts (SQL: 336 hours). */
export const AWARD_VOTING_TAIL_DAYS = 14;

const DAY_MS = 86_400_000;

export type AwardId =
  | "award_offense"
  | "award_defense"
  | "award_fun"
  | "award_community"
  | "award_improved"
  | "award_rookie";

/**
 * Who can be nominated:
 * `ranked` - at least RANKED_MIN_GAMES games in the season.
 * `rookie` - ranked in the season, and never ranked in an earlier one.
 */
export type AwardNominees = "ranked" | "rookie";

export type SeasonAward = { id: AwardId; icon: string; nominees: AwardNominees };

/**
 * Fixed in code by design, in ballot order. Names are translated
 * (`seasonAwards.awards.<id>`). The ids are also the CHECK list on
 * season_award_votes.award_id and cast_award_vote's list.
 */
export const SEASON_AWARDS: readonly SeasonAward[] = [
  { id: "award_offense", icon: "⚔️", nominees: "ranked" },
  { id: "award_defense", icon: "🛡️", nominees: "ranked" },
  { id: "award_fun", icon: "🎉", nominees: "ranked" },
  { id: "award_community", icon: "🤝", nominees: "ranked" },
  { id: "award_improved", icon: "🚀", nominees: "ranked" },
  { id: "award_rookie", icon: "🌱", nominees: "rookie" },
];

/** One pick on the caller's ballot, as RLS returns it (own rows only). */
export type AwardVote = {
  season_id: string;
  award_id: AwardId;
  voter_user_id: string;
  nominee_player_id: string;
  updated_at: string;
};

/**
 * How many have voted, overall and per award (award_turnout) - never for whom.
 * `eligible` is the linked user/admin accounts right now.
 */
export type AwardTurnout = {
  voters: number;
  eligible: number;
  awards: Partial<Record<AwardId, number>>;
};

/**
 * "voters of eligible" for display. A voter demoted or unlinked after voting
 * still counts as a voter but no longer as eligible, so eligible is clamped up
 * rather than showing "9 of 8".
 */
export function turnoutRatio(turnout: AwardTurnout): { voters: number; eligible: number } {
  return { voters: turnout.voters, eligible: Math.max(turnout.eligible, turnout.voters) };
}

/** The season fields the window reads. `awards_finalized_at` arrives with #122. */
export type AwardSeason = Pick<
  Season,
  "number" | "started_at" | "ended_at" | "planned_end_at" | "voting_opened_at" | "voting_closes_at"
> & { awards_finalized_at?: string | null };

export type AwardVotingStatus = "not_open" | "open" | "closed" | "finalized";

/** Unparseable or absent timestamps count as "not set" rather than throwing. */
function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/** The season after `season`, which is what closes its ballot. */
export function nextSeasonOf<T extends Pick<Season, "number">>(
  season: Pick<Season, "number">,
  seasons: T[],
): T | null {
  return seasons.find((s) => s.number === season.number + 1) ?? null;
}

/**
 * When a season's ballot opens and closes, in ms. It opens at the earliest of
 * the admin's "Open voting now", a lead week before the planned end, and the
 * actual end (so every season gets a vote); null while none is set. It closes
 * at the admin's closing date (`voting_closes_at`, "Close voting now" or the
 * auto-close field) if one is set - earlier or later than the default - and
 * otherwise two weeks into the next season; null while neither exists.
 */
export function awardVotingWindow(
  season: AwardSeason,
  nextSeason: Pick<Season, "started_at"> | null,
): { opensAt: number | null; closesAt: number | null } {
  const plannedEnd = parseTime(season.planned_end_at);
  const triggers = [
    parseTime(season.voting_opened_at),
    plannedEnd === null ? null : plannedEnd - AWARD_VOTING_LEAD_DAYS * DAY_MS,
    parseTime(season.ended_at),
  ].filter((t): t is number => t !== null);
  const nextStart = nextSeason ? parseTime(nextSeason.started_at) : null;
  const defaultClose = nextStart === null ? null : nextStart + AWARD_VOTING_TAIL_DAYS * DAY_MS;
  return {
    opensAt: triggers.length > 0 ? Math.min(...triggers) : null,
    closesAt: parseTime(season.voting_closes_at) ?? defaultClose,
  };
}

/** Half-open like the SQL: open from `opensAt` (inclusive) to `closesAt` (exclusive). */
export function awardVotingStatus(
  season: AwardSeason,
  nextSeason: Pick<Season, "started_at"> | null,
  now: number,
): AwardVotingStatus {
  if (season.awards_finalized_at) return "finalized";
  const { opensAt, closesAt } = awardVotingWindow(season, nextSeason);
  if (closesAt !== null && now >= closesAt) return "closed";
  if (opensAt === null || now < opensAt) return "not_open";
  return "open";
}

/**
 * What to say about a season's voting, as a `seasonDialog.*` key plus the
 * moment it names. Shared by the season info row and the admin block, so the
 * two can't describe the same window differently.
 */
export type VotingStatusLabel =
  | { key: "votingFinalized" }
  | { key: "votingClosed"; at: number }
  | { key: "votingOpenUntil"; at: number }
  | { key: "votingOpenUntilNext" }
  | { key: "votingOpens"; at: number }
  | { key: "votingOpensAtEnd" };

export function votingStatusLabel(
  season: AwardSeason,
  nextSeason: Pick<Season, "started_at"> | null,
  now: number,
): VotingStatusLabel {
  const status = awardVotingStatus(season, nextSeason, now);
  const { opensAt, closesAt } = awardVotingWindow(season, nextSeason);
  if (status === "finalized") return { key: "votingFinalized" };
  // closed implies a closing moment: nothing else can close a ballot.
  if (status === "closed") return { key: "votingClosed", at: closesAt! };
  if (status === "open") {
    return closesAt === null
      ? { key: "votingOpenUntilNext" }
      : { key: "votingOpenUntil", at: closesAt };
  }
  return opensAt === null ? { key: "votingOpensAtEnd" } : { key: "votingOpens", at: opensAt };
}

/**
 * Seasons whose ballot is open at `now`, oldest first (it closes first).
 * Normally one; two overlap only when a new season's voting is opened within
 * two weeks of its start.
 */
export function seasonsOpenForVoting<T extends AwardSeason & Pick<Season, "id">>(
  seasons: T[],
  now: number,
): T[] {
  return seasons
    .filter((s) => awardVotingStatus(s, nextSeasonOf(s, seasons), now) === "open")
    .sort((a, b) => a.number - b.number);
}

type StatsRow = Pick<PlayerSeasonStats, "player_id" | "season_id" | "wins" | "losses">;

const gamesOf = (row: StatsRow) => row.wins + row.losses;

/**
 * Who may be nominated for `award` in `season`, by player id. Live: during the
 * first voting week the season is still running, so this can change - the
 * server re-checks every vote, and #122 again at the close.
 *
 * Games are series from player_season_stats (wins + losses), the same count
 * the Leaderboard's ranked badge and the season placements use.
 */
export function eligibleNomineeIds(
  award: SeasonAward,
  season: Pick<Season, "id" | "number">,
  seasons: Pick<Season, "id" | "number">[],
  seasonStats: StatsRow[],
): Set<string> {
  const ids = new Set<string>();
  for (const row of seasonStats) {
    if (row.season_id !== season.id) continue;
    if (gamesOf(row) >= RANKED_MIN_GAMES) ids.add(row.player_id);
  }
  if (award.nominees === "rookie") {
    const earlier = new Set(
      seasons.filter((s) => s.number < season.number).map((s) => s.id),
    );
    for (const row of seasonStats) {
      if (earlier.has(row.season_id) && gamesOf(row) >= RANKED_MIN_GAMES) {
        ids.delete(row.player_id);
      }
    }
  }
  return ids;
}

/**
 * `vote` - a linked user/admin. `link` - a user/admin who could vote once they
 * claim their player. `none` - viewers and visitors, who can't claim either
 * (a linked account demoted to viewer included; cast_award_vote refuses it).
 */
export type BallotAccess = "vote" | "link" | "none";

export function ballotAccess(me: Me): BallotAccess {
  if (me.role !== "user" && me.role !== "admin") return "none";
  return me.myPlayerId ? "vote" : "link";
}

/** The caller's picks for one season, by award. */
export function picksForSeason(
  votes: AwardVote[],
  seasonId: string,
): Partial<Record<AwardId, string>> {
  const picks: Partial<Record<AwardId, string>> = {};
  for (const v of votes) {
    if (v.season_id === seasonId) picks[v.award_id] = v.nominee_player_id;
  }
  return picks;
}

/**
 * The awards the voter can pick in: someone besides themselves qualifies, or
 * they've picked in it already (a pick who stopped qualifying stays visible,
 * with a warning, and can be cleared). In a season where every ranked player
 * was ranked before, that leaves out the rookie award - the ballot disables it
 * and "x/N picked" doesn't wait for it.
 */
export function votableAwardIds(
  season: Pick<Season, "id" | "number">,
  seasons: Pick<Season, "id" | "number">[],
  seasonStats: StatsRow[],
  myPlayerId: string | null,
  picks: Partial<Record<AwardId, string>>,
): Set<AwardId> {
  const ids = new Set<AwardId>();
  for (const award of SEASON_AWARDS) {
    const nominees = eligibleNomineeIds(award, season, seasons, seasonStats);
    if (myPlayerId) nominees.delete(myPlayerId);
    if (nominees.size > 0 || picks[award.id]) ids.add(award.id);
  }
  return ids;
}

/**
 * Whether this pick is the voter's first in the season - the one that earns
 * Democracy!. A ballot cleared and picked in again reads as a first pick too;
 * the server keeps the original date either way.
 */
export function isFirstPick(
  votes: AwardVote[],
  seasonId: string,
  nomineePlayerId: string | null,
): boolean {
  return nomineePlayerId !== null && !votes.some((v) => v.season_id === seasonId);
}

/**
 * A season date typed as Swiss text - the planned end or the voting close -
 * which must come after the season's start (the seasons CHECKs).
 */
export type SeasonDate = ParsedMoment | { kind: "before_start" };

export function parseSeasonDate(text: string, startedAtMs: number): SeasonDate {
  const parsed = parseSwissDateTime(text);
  if (parsed.kind === "ok" && Date.parse(parsed.iso) <= startedAtMs) {
    return { kind: "before_start" };
  }
  return parsed;
}

/** A row of season_award_results: one nominee's votes in a counted season. */
export type AwardResult = {
  season_id: string;
  award_id: AwardId;
  player_id: string;
  votes: number;
  is_winner: boolean;
};

/** One nominee's place in an award. */
export type AwardNominee = {
  playerId: string;
  /** As the given player list has it; "?" for a player missing from it. */
  name: string;
  votes: number;
  /** 1 + the nominees with more votes, so a tie shares a place (1, 1, 3). */
  rank: number;
  isWinner: boolean;
};

/** One award's outcome in a counted season, for display. */
export type AwardStanding = {
  award: SeasonAward;
  /** Most votes first, alphabetical within a tie. */
  nominees: AwardNominee[];
  totalVotes: number;
  /**
   * Whether the award has a winner. A count always crowns the most-voted, so
   * this is false only for an award nobody voted in.
   */
  awarded: boolean;
};

/**
 * A counted season's results per award, in ballot order. The winners come from
 * the stored `is_winner` (the count decided them), not from re-deriving here.
 * `players` is the list from get_players(), so a tie is ordered by the names
 * this viewer sees - anonymous ones included.
 */
export function awardStandings(
  results: AwardResult[],
  seasonId: string,
  players: NamedPlayer[],
): AwardStanding[] {
  const nameOf = new Map(players.map((p) => [p.id, p.name]));
  return SEASON_AWARDS.map((award) => {
    const rows = results.filter((r) => r.season_id === seasonId && r.award_id === award.id);
    const nominees = rows
      .map((r) => ({
        playerId: r.player_id,
        name: nameOf.get(r.player_id) ?? "?",
        votes: r.votes,
        rank: 1 + rows.filter((other) => other.votes > r.votes).length,
        isWinner: r.is_winner,
      }))
      .sort(
        (a, b) =>
          b.votes - a.votes ||
          comparePlayerNames(a, b) ||
          a.playerId.localeCompare(b.playerId),
      );
    const totalVotes = nominees.reduce((sum, n) => sum + n.votes, 0);
    return { award, nominees, totalVotes, awarded: nominees.some((n) => n.isWinner) };
  });
}

/** The codes the voting and counting RPCs raise. */
export const AWARD_ERROR_CODES = [
  "not_allowed",
  "voter_not_linked",
  "unknown_award",
  "voting_not_open",
  "self_vote",
  "nominee_not_eligible",
  "season_not_active",
  "season_not_found",
] as const;

/** Translation key for a voting RPC error, or null for anything unexpected. */
export function awardErrorKey(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("message" in error)) {
    return null;
  }
  const message = (error as { message: unknown }).message;
  return (AWARD_ERROR_CODES as readonly unknown[]).includes(message)
    ? `seasonAwards.errors.${message}`
    : null;
}
