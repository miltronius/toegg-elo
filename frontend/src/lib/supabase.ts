import { createClient } from "@supabase/supabase-js";
import { recomputeAllAchievements, type AwardVoterRow } from "./achievements";
import { didLose, didWin } from "./eloHistory";
import { fetchAllRows } from "./fetchAll";
import { releaseBannerMessage, releaseBannerWindow } from "./banners";
import { avatarFileName } from "./avatars";
import type { AwardId, AwardResult, AwardTurnout, AwardVote } from "./seasonAwards";

// The anon key is also known as the publishable key in Supabase
// Both refer to the same public key found in your project settings
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || "";
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY || "";

export const supabase = createClient(supabaseUrl, supabaseKey);

// Timestamp of the most recent mutation initiated by THIS browser tab. Stamped
// at the *start* of each mutation (the edge-function / DB write emits realtime
// events while the call is still in flight, so a post-success stamp can race
// the echo). The realtime sync reads this to avoid toasting us about our own
// changes. See useRealtimeSync.
let lastLocalMutationAt = 0;
export function markLocalMutation(): void {
  lastLocalMutationAt = Date.now();
}
export function getLastLocalMutationAt(): number {
  return lastLocalMutationAt;
}

export type Role = "viewer" | "user" | "admin";

export type Profile = {
  id: string;
  email: string;
  role: Role;
  created_at: string;
};

export async function getMyRole(): Promise<Role> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user!.id)
    .single();
  if (error) throw error;
  return data.role as Role;
}

export async function getAllProfiles(): Promise<Profile[]> {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function updateUserRole(userId: string, role: Role) {
  const { error } = await supabase
    .from("profiles")
    .update({ role })
    .eq("id", userId);
  if (error) throw error;
}

export type PlayerAccount = {
  player_id: string;
  user_id: string;
  linked_at: string;
};

/** The caller's own linked player, or null. RLS only returns your own row. */
export async function getMyPlayerId(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("player_accounts")
    .select("player_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data?.player_id ?? null;
}

/** Admin-only (RLS): every link, for User Management. */
export async function getAllPlayerAccounts(): Promise<PlayerAccount[]> {
  const { data, error } = await supabase.from("player_accounts").select("*");
  if (error) throw error;
  return data ?? [];
}

// The meta-achievements count That's Me!, so a link change can move them.
const META_ACHIEVEMENT_IDS = [
  "achievement_hunter",
  "completionist",
  "completionist_30",
];

/**
 * Brings achievements in line with something that happened outside a match
 * (a link change, a season ending) without waiting for the next one. Only
 * adds: the recompute never deletes. Non-fatal: the change itself already
 * succeeded, and every recorded match recomputes anyway.
 */
export async function recomputeAchievements(): Promise<void> {
  try {
    const [players, matches] = await Promise.all([getPlayers(), getMatches()]);
    await recomputeAllAchievements(supabase, players, matches);
  } catch (err) {
    console.error("Achievement recompute failed:", err);
  }
}

/**
 * A link only ever adds (the RPC wrote That's Me!, a meta may now be due). An
 * unlink can take a meta away, but the recompute never deletes - so the
 * player's metas are dropped first and the recompute gives back the ones still
 * earned, with their original dates (admin-only, like every
 * player_achievements delete).
 */
async function recomputeAfterLinkChange(unlinkedPlayerId?: string) {
  if (unlinkedPlayerId) {
    const { error } = await supabase
      .from("player_achievements")
      .delete()
      .eq("player_id", unlinkedPlayerId)
      .in("achievement_id", META_ACHIEVEMENT_IDS);
    if (error) {
      console.error("Achievement recompute after link change failed:", error);
      return;
    }
  }
  await recomputeAchievements();
}

// The link RPCs raise plain codes (player_already_linked, ...) as the error
// message; playerLinking.ts turns them into translated text.
export async function claimPlayer(playerId: string) {
  markLocalMutation();
  const { error } = await supabase.rpc("claim_player", {
    p_player_id: playerId,
  });
  if (error) throw error;
  await recomputeAfterLinkChange();
}

export async function adminLinkPlayer(userId: string, playerId: string) {
  markLocalMutation();
  const { error } = await supabase.rpc("admin_link_player", {
    p_user_id: userId,
    p_player_id: playerId,
  });
  if (error) throw error;
  await recomputeAfterLinkChange();
}

export async function unlinkPlayer(playerId: string) {
  markLocalMutation();
  const { error } = await supabase.rpc("unlink_player", {
    p_player_id: playerId,
  });
  if (error) throw error;
  await recomputeAfterLinkChange(playerId);
}

export type Player = {
  id: string;
  name: string;
  current_elo: number;
  matches_played: number;
  wins: number;
  losses: number;
  created_at: string;
  // Musician name shown to viewers / logged-out users instead of the real name.
  // Populated only for user/admin callers by the get_players RPC (null for others).
  anonymous_name: string | null;
  /** Whether an account has claimed this player. Never says which account. */
  is_linked: boolean;
  /**
   * Object name of the player's picture in the `avatars` bucket (#148). Only
   * user/admin callers get it - for anyone else it's null, since a face would
   * undo the anonymous name. Turn it into a URL with `avatarUrl`.
   */
  avatar_path?: string | null;
};

/**
 * One game of a recorded series. `w` is always set; the goals are optional, so
 * a session can be entered as a plain tally of winners when nobody kept score.
 * Goals are display-only and never enter the ELO math.
 */
export type MatchGame = {
  w: "A" | "B";
  a: number | null;
  b: number | null;
};

export type Match = {
  id: string;
  team_a_player_1_id: string;
  team_a_player_2_id: string;
  team_b_player_1_id: string;
  team_b_player_2_id: string;
  /** Derived from the game tally; kept because every aggregation reads it. */
  winning_team: "A" | "B";
  team_a_games: number;
  team_b_games: number;
  /** null on matches recorded before series existed - no breakdown to show. */
  games: MatchGame[] | null;
  season_id: string | null;
  created_at: string;
};

export type EloHistory = {
  id: string;
  player_id: string;
  match_id: string | null;
  season_id: string | null;
  elo_before: number;
  elo_after: number;
  elo_change: number;
  /**
   * The recorded result. null on inactivity-penalty rows and on anything
   * written before the column existed - read it through `didWin`/`didLose` in
   * lib/eloHistory.ts rather than directly.
   */
  won: boolean | null;
  created_at: string;
};

export async function getPlayers(): Promise<Player[]> {
  // Reads go through the get_players RPC so the server can swap real names for
  // anonymous (musician) names when the caller isn't a user/admin. The RPC already
  // orders by current_elo descending.
  const { data, error } = await supabase.rpc("get_players");

  if (error) throw error;
  return (data ?? []) as Player[];
}

export async function createPlayer(
  name: string,
  anonymousName: string,
): Promise<Player> {
  markLocalMutation();
  const { data, error } = await supabase
    .from("players")
    .insert({ name, anonymous_name: anonymousName })
    .select()
    .single();

  if (error) throw error;
  return data;
}

/**
 * Record a series. The edge function derives the game tally and the winning
 * team from `games`, so a level series is rejected there as well as in the form.
 */
export async function recordMatch(
  teamAPlayer1Id: string,
  teamAPlayer2Id: string,
  teamBPlayer1Id: string,
  teamBPlayer2Id: string,
  games: MatchGame[],
) {
  markLocalMutation();
  const response = await supabase.functions.invoke("calculate-elo", {
    body: {
      teamAPlayer1Id,
      teamAPlayer2Id,
      teamBPlayer1Id,
      teamBPlayer2Id,
      games,
    },
  });

  if (response.error) throw response.error;
  return response.data;
}

export async function getMatches(): Promise<Match[]> {
  return fetchAllRows<Match>((from, to) =>
    supabase
      .from("matches")
      .select("*")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
}

export async function getEloHistory(playerId: string): Promise<EloHistory[]> {
  return fetchAllRows<EloHistory>((from, to) =>
    supabase
      .from("elo_history")
      .select("*")
      .eq("player_id", playerId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
}

export async function deleteMatch(matchId: string) {
  markLocalMutation();
  // First, get the match to know which players and season were involved
  const { data: matchData } = await supabase
    .from("matches")
    .select(
      "team_a_player_1_id, team_a_player_2_id, team_b_player_1_id, team_b_player_2_id, season_id",
    )
    .eq("id", matchId)
    .single();

  if (!matchData) throw new Error("Match not found");

  const affectedPlayerIds = [
    matchData.team_a_player_1_id,
    matchData.team_a_player_2_id,
    matchData.team_b_player_1_id,
    matchData.team_b_player_2_id,
  ];
  const seasonId: string | null = matchData.season_id;

  // Delete elo_history records for this match
  const { error: historyError } = await supabase
    .from("elo_history")
    .delete()
    .eq("match_id", matchId);

  if (historyError) throw historyError;

  // Delete the match
  const { error: matchError } = await supabase
    .from("matches")
    .delete()
    .eq("id", matchId);

  if (matchError) throw matchError;

  // Recalculate stats for each affected player
  for (const playerId of affectedPlayerIds) {
    const playerHistory = await getEloHistory(playerId);
    // Only real matches (not inactivity penalties) count for wins/losses/matches_played
    const matchOnlyHistory = playerHistory.filter((h) => h.match_id !== null);

    if (playerHistory.length > 0) {
      const lastEntry = playerHistory[0]; // most recent entry (may be a penalty)
      await supabase
        .from("players")
        .update({
          current_elo: lastEntry.elo_after,
          matches_played: matchOnlyHistory.length,
          wins: matchOnlyHistory.filter(didWin).length,
          losses: matchOnlyHistory.filter(didLose).length,
        })
        .eq("id", playerId);
    } else {
      // Reset to default if no history left
      await supabase
        .from("players")
        .update({
          current_elo: 1500,
          matches_played: 0,
          wins: 0,
          losses: 0,
        })
        .eq("id", playerId);
    }

    // Update player_season_stats for the affected season
    if (seasonId) {
      const seasonHistory = playerHistory.filter(
        (h) => h.season_id === seasonId,
      );
      const seasonMatchHistory = seasonHistory.filter(
        (h) => h.match_id !== null,
      );
      // Most recent season entry (including any inactivity penalties) drives current_season_elo
      const lastSeasonEntry = seasonHistory[0];

      const { data: existingStats } = await supabase
        .from("player_season_stats")
        .select("elo_at_start")
        .eq("player_id", playerId)
        .eq("season_id", seasonId)
        .single();

      if (existingStats) {
        // current_season_elo is normalized to 1500 at season start, so convert
        // from all-time elo_after using: 1500 + (alltime_elo - elo_at_start)
        const currentSeasonElo = lastSeasonEntry
          ? 1500 + (lastSeasonEntry.elo_after - existingStats.elo_at_start)
          : 1500;
        await supabase
          .from("player_season_stats")
          .update({
            current_season_elo: currentSeasonElo,
            wins: seasonMatchHistory.filter(didWin).length,
            losses: seasonMatchHistory.filter(didLose).length,
            last_match_at: seasonMatchHistory[0]?.created_at ?? null,
          })
          .eq("player_id", playerId)
          .eq("season_id", seasonId);
      }
    }
  }
}

export async function deletePlayer(playerId: string) {
  markLocalMutation();
  // Delete all elo_history for this player
  await supabase.from("elo_history").delete().eq("player_id", playerId);

  // Delete all matches involving this player
  const { data: matches } = await supabase
    .from("matches")
    .select("id")
    .or(
      `team_a_player_1_id.eq.${playerId},team_a_player_2_id.eq.${playerId},team_b_player_1_id.eq.${playerId},team_b_player_2_id.eq.${playerId}`,
    );

  if (matches) {
    for (const match of matches) {
      await deleteMatch(match.id);
    }
  }

  // Delete the player
  const { error } = await supabase.from("players").delete().eq("id", playerId);

  if (error) throw error;
}

/**
 * Renames go through rename_player, which applies the rule of canRenamePlayer:
 * RLS lets only admins update `players` directly, and it hides the row from
 * anyone else's UPDATE instead of reporting an error. A refusal throws one of
 * the codes linkErrorKey knows.
 */
export async function updatePlayerName(playerId: string, newName: string) {
  markLocalMutation();
  const { error } = await supabase.rpc("rename_player", {
    p_player_id: playerId,
    p_name: newName,
  });

  if (error) throw error;
}

export async function updatePlayerAnonymousName(
  playerId: string,
  anonymousName: string,
) {
  markLocalMutation();
  const { error } = await supabase.rpc("rename_player", {
    p_player_id: playerId,
    p_anonymous_name: anonymousName,
  });

  if (error) throw error;
}

export type Season = {
  id: string;
  number: number;
  name: string;
  k_factor: number;
  /**
   * How far each player's rating is pulled towards their partner's before
   * expectations are computed: 0 ignores the partner, 0.5 is the plain
   * team-average model. See lib/elo.ts.
   */
  partner_weight: number;
  inactivity_penalty_percent: number;
  started_at: string;
  ended_at: string | null;
  /**
   * When the admin means to end it; award voting opens AWARD_VOTING_LEAD_DAYS
   * before (lib/seasonAwards.ts). Optional only so fixtures written before #121
   * still type-check - `select("*")` always returns it once migrated.
   */
  planned_end_at?: string | null;
  /** Set by "Open voting now" (open_award_voting), in server time. */
  voting_opened_at?: string | null;
  /**
   * The admin's closing date for award voting, replacing the default of 14
   * days into the next season. "Close voting now" sets it to server time.
   */
  voting_closes_at?: string | null;
  /** When an admin counted the award votes (finalize_season_awards); then final. */
  awards_finalized_at?: string | null;
  is_active: boolean;
  created_at: string;
};

export type PlayerSeasonStats = {
  id: string;
  player_id: string;
  season_id: string;
  elo_at_start: number;
  current_season_elo: number;
  wins: number;
  losses: number;
  last_match_at: string | null;
  created_at: string;
};

export async function getActiveSeason(): Promise<Season | null> {
  const { data, error } = await supabase
    .from("seasons")
    .select("*")
    .eq("is_active", true)
    .single();
  if (error) return null;
  return data as Season;
}

export async function getSeasons(): Promise<Season[]> {
  const { data, error } = await supabase
    .from("seasons")
    .select("*")
    .order("number", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Season[];
}

export async function getPlayerSeasonStats(
  seasonId: string,
): Promise<PlayerSeasonStats[]> {
  const { data, error } = await supabase
    .from("player_season_stats")
    .select("*")
    .eq("season_id", seasonId);
  if (error) throw error;
  return (data ?? []) as PlayerSeasonStats[];
}

export async function getAllPlayerSeasonStats(): Promise<PlayerSeasonStats[]> {
  return fetchAllRows<PlayerSeasonStats>((from, to) =>
    supabase
      .from("player_season_stats")
      .select("*")
      .order("id")
      .range(from, to),
  );
}

export async function endSeasonAndStartNew(
  newSeasonName: string,
  newKFactor: number,
  newPenaltyPercent: number,
  newPartnerWeight: number,
  newPlannedEndAt: string | null,
): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.rpc("end_season_and_start_new", {
    new_season_name: newSeasonName,
    new_k_factor: newKFactor,
    new_penalty_percent: newPenaltyPercent,
    new_partner_weight: newPartnerWeight,
    new_planned_end_at: newPlannedEndAt,
  });
  if (error) throw error;
  // Ending a season doesn't go through calculate-elo, so the placements it
  // just made final would otherwise wait for the next recorded match.
  await recomputeAchievements();
}

export type SeasonVotingSchedule = Partial<
  Pick<Season, "planned_end_at" | "voting_closes_at">
>;

/**
 * Admin-only (RLS "Admins can update seasons"): the planned end and/or the
 * award voting close. A field left out is untouched; null clears it.
 */
export async function updateSeasonVotingSchedule(
  seasonId: string,
  schedule: SeasonVotingSchedule,
): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.from("seasons").update(schedule).eq("id", seasonId);
  if (error) throw error;
}

/** Admin-only: closes a season's open award voting now, in server time. */
export async function closeAwardVoting(seasonId: string): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.rpc("close_award_voting", { p_season_id: seasonId });
  if (error) throw error;
}

/** Admin-only: opens the running season's award voting now, in server time. */
export async function openAwardVoting(seasonId: string): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.rpc("open_award_voting", { p_season_id: seasonId });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Season Awards voting
// ---------------------------------------------------------------------------

export type { AwardResult, AwardTurnout, AwardVote } from "./seasonAwards";

/**
 * The caller's own votes, every season. RLS returns nobody else's - admins
 * included - so this is a ballot, never a tally.
 */
export async function getMyAwardVotes(): Promise<AwardVote[]> {
  const { data, error } = await supabase
    .from("season_award_votes")
    .select("season_id, award_id, voter_user_id, nominee_player_id, updated_at");
  if (error) throw error;
  return (data ?? []) as AwardVote[];
}

/** Turnout for one season's ballot: counts only (award_turnout). */
export async function getAwardTurnout(seasonId: string): Promise<AwardTurnout> {
  const { data, error } = await supabase.rpc("award_turnout", { p_season_id: seasonId });
  if (error) throw error;
  const raw = (data ?? {}) as Partial<AwardTurnout>;
  return { voters: raw.voters ?? 0, eligible: raw.eligible ?? 0, awards: raw.awards ?? {} };
}

/**
 * Every counted season's results (season_award_results): votes per nominee,
 * winners marked. Public, like the standings - who voted for whom is gone by
 * the time a row exists.
 */
export async function getSeasonAwardResults(): Promise<AwardResult[]> {
  const { data, error } = await supabase
    .from("season_award_results")
    .select("season_id, award_id, player_id, votes, is_winner");
  if (error) throw error;
  return (data ?? []) as AwardResult[];
}

/**
 * Who voted in which season, never for whom (season_award_voters) - the
 * record Democracy! is rebuilt from, since the count deletes the ballots.
 */
export async function getSeasonAwardVoters(): Promise<AwardVoterRow[]> {
  const { data, error } = await supabase
    .from("season_award_voters")
    .select("season_id, player_id, first_voted_at");
  if (error) throw error;
  return (data ?? []) as AwardVoterRow[];
}

/**
 * Admin-only: closes a still-open ballot and counts it (finalize_season_awards),
 * then recomputes achievements so the meta tiers see the new award wins - the
 * count doesn't go through calculate-elo, like ending a season.
 */
export async function finalizeSeasonAwards(seasonId: string): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.rpc("finalize_season_awards", { p_season_id: seasonId });
  if (error) throw error;
  await recomputeAchievements();
}

/**
 * Sets one pick, or clears it with null. The RPC raises the bare codes in
 * seasonAwards.ts's AWARD_ERROR_CODES; awardErrorKey translates them.
 */
export async function castAwardVote(
  seasonId: string,
  awardId: AwardId,
  nomineePlayerId: string | null,
): Promise<void> {
  const { error } = await supabase.rpc("cast_award_vote", {
    p_season_id: seasonId,
    p_award_id: awardId,
    p_nominee_player_id: nomineePlayerId,
  });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Message banners
// ---------------------------------------------------------------------------

export type { Banner, BannerAudience } from "./banners";

/**
 * The admin-editable fields; the rest are server-defaulted. `season_id` is
 * absent on purpose - it is set once by the `create_season_banner` trigger and
 * an edit must not detach a banner from its season.
 */
export type BannerInput = {
  /** NULL on a season banner reverts it to the translated default. */
  message: string | null;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
  audience: import("./banners").BannerAudience;
};

/**
 * Everything the caller is allowed to see. RLS does the audience and
 * expiry filtering, so this is the public list for viewers and the full list
 * (hidden + expired rows included) for admins - the admin section and the
 * banner itself both read from this one fetch.
 *
 * This one query degrades to an empty list instead of throwing: it runs inside
 * the dashboard's single `Promise.all`, so a rejection here would blank the
 * whole app. An announcement bar is not worth that, and the frontend can ship
 * before the migration is applied. The warning keeps a genuine failure (a bad
 * RLS policy, say) visible rather than silent.
 */
export async function getBanners(): Promise<import("./banners").Banner[]> {
  const { data, error } = await supabase
    .from("banners")
    .select("*")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: false });
  if (error) {
    console.warn("Could not load message banners:", error.message);
    return [];
  }
  return (data ?? []) as import("./banners").Banner[];
}

export async function createBanner(input: BannerInput): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.from("banners").insert(input);
  if (error) throw error;
}

export async function updateBanner(
  id: string,
  input: Partial<BannerInput>,
): Promise<void> {
  markLocalMutation();
  const { error } = await supabase
    .from("banners")
    .update({ ...input, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteBanner(id: string): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.from("banners").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Announce a release: an ordinary banner plus the version that makes it open
 * the changelog. The unique index on release_version rejects a second one.
 */
export async function announceRelease(
  version: string,
  nowMs = Date.now(),
): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.from("banners").insert({
    message: releaseBannerMessage(version),
    release_version: version,
    ...releaseBannerWindow(nowMs),
    is_active: true,
    audience: "everyone",
  });
  if (error) throw error;
}

/**
 * Apply a whole running order at once, `ids` in the order they should show.
 * One RPC rather than N updates so the reorder is atomic and produces a single
 * realtime burst; the function skips rows already in place.
 */
export async function reorderBanners(ids: string[]): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.rpc("set_banner_order", { p_ids: ids });
  if (error) throw error;
}

export type TeamNameRow = {
  player_id_lo: string;
  player_id_hi: string;
  name: string | null;
  alias_1: string | null;
  alias_2: string | null;
  color: string | null;
  updated_at: string;
};

export async function getTeamNames(): Promise<TeamNameRow[]> {
  const { data, error } = await supabase.from("team_names").select("*");
  if (error) throw error;
  return data ?? [];
}

export async function upsertTeamName(
  playerIdLo: string,
  playerIdHi: string,
  name: string | null,
  alias1: string | null,
  alias2: string | null,
  color: string | null,
): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.from("team_names").upsert(
    {
      player_id_lo: playerIdLo,
      player_id_hi: playerIdHi,
      name,
      alias_1: alias1,
      alias_2: alias2,
      color,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "player_id_lo,player_id_hi" },
  );
  if (error) throw error;
}

// ---- Profile pictures (#148) ----

const AVATAR_BUCKET = "avatars";

/**
 * Upload an already prepared picture (see `prepareAvatar`) under a fresh
 * random name and return that name. Nothing points at it until
 * `setPlayerAvatar`/`setTeamAvatar` stores it.
 */
export async function uploadAvatar(blob: Blob): Promise<string> {
  const name = avatarFileName(blob.type);
  if (!name) throw new Error("invalid_avatar");
  const { error } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(name, blob, { contentType: blob.type, cacheControl: "31536000" });
  if (error) throw error;
  return name;
}

/**
 * Best-effort removal of a picture nobody points at any more. The policy only
 * lets the uploader or an admin delete, so this can quietly do nothing.
 */
export async function removeAvatarFile(path: string): Promise<void> {
  const { error } = await supabase.storage.from(AVATAR_BUCKET).remove([path]);
  if (error) console.warn("Could not remove old avatar:", error.message);
}

/**
 * Set (or with null, remove) a player's picture through set_player_avatar,
 * which applies the rename rule (canRenamePlayer). Refusals throw codes
 * linkErrorKey knows.
 */
export async function setPlayerAvatar(
  playerId: string,
  path: string | null,
): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.rpc("set_player_avatar", {
    p_player_id: playerId,
    p_path: path,
  });
  if (error) throw error;
}

export type TeamAvatarRow = {
  player_id_lo: string;
  player_id_hi: string;
  avatar_path: string;
};

/** Empty for viewers and visitors (RLS), like `Player.avatar_path`. */
export async function getTeamAvatars(): Promise<TeamAvatarRow[]> {
  const { data, error } = await supabase
    .from("team_avatars")
    .select("player_id_lo, player_id_hi, avatar_path");
  if (error) throw error;
  return data ?? [];
}

export async function setTeamAvatar(
  playerIdLo: string,
  playerIdHi: string,
  path: string | null,
): Promise<void> {
  markLocalMutation();
  const { error } = await supabase.rpc("set_team_avatar", {
    p_player_id_lo: playerIdLo,
    p_player_id_hi: playerIdHi,
    p_path: path,
  });
  if (error) throw error;
}

export async function getAllEloHistory(): Promise<EloHistory[]> {
  // Paged: a bare select stops at 1000 rows, and ascending order meant the
  // newest match's rows were the ones dropped (2026-11).
  return fetchAllRows<EloHistory>((from, to) =>
    supabase
      .from("elo_history")
      .select("*")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
}

// ---------------------------------------------------------------------------
// Achievements
// ---------------------------------------------------------------------------

export type { PlayerAchievementRow } from "./achievements";

export async function getAllPlayerAchievements() {
  return fetchAllRows<import("./achievements").PlayerAchievementRow>(
    (from, to) =>
      supabase
        .from("player_achievements")
        .select("*")
        .order("id")
        .range(from, to),
  );
}

export async function getPlayerAchievements(playerId: string) {
  const { data, error } = await supabase
    .from("player_achievements")
    .select("*")
    .eq("player_id", playerId);
  if (error) throw error;
  return (data ?? []) as import("./achievements").PlayerAchievementRow[];
}

/**
 * Admin-only: wipe the derived achievements cache and rebuild it from scratch
 * so changed unlock logic is fully reflected. unlocked_at is recomputed from
 * historical match/ELO dates, so timestamps stay correct after the rebuild.
 * Requires the admin role (DELETE on player_achievements is admin-only via RLS).
 */
export async function recomputeAllAchievementsAdmin(): Promise<{
  players: number;
  matches: number;
}> {
  // Read everything the rebuild needs *before* the delete: a failing read
  // afterwards would leave the table empty.
  const [players, matches, links, seasons, seasonStats, awardResults, awardVoters] =
    await Promise.all([
      getPlayers(),
      getMatches(),
      getAllPlayerAccounts(),
      getSeasons(),
      getAllPlayerSeasonStats(),
      getSeasonAwardResults(),
      getSeasonAwardVoters(),
    ]);

  // Clear every row first: recomputeAllAchievements upserts with
  // ignoreDuplicates and never deletes, so stale rows must be removed here.
  const { error: deleteError } = await supabase
    .from("player_achievements")
    .delete()
    .not("id", "is", null);
  if (deleteError) throw deleteError;

  await recomputeAllAchievements(supabase, players, matches, {
    links,
    seasons,
    seasonStats,
    awardResults: awardResults.filter((r) => r.is_winner),
    awardVoters,
  });
  return { players: players.length, matches: matches.length };
}
