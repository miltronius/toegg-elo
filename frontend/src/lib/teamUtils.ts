import { Match, Player, PlayerSeasonStats, Season } from "./supabase";
import { TeamAvatarRow, TeamNameRow } from "./supabase";
import { hashHue, hslHex } from "./colors";
import { GoalTally, addMatchGoals, emptyGoalTally } from "./goals";

export type HeadToHead = {
  teamAWins: number;
  teamBWins: number;
  totalMatches: number;
};

// All-time head-to-head record between two specific pairings, regardless of
// which side ("A"/"B") each pairing played on in a given stored match.
export function getHeadToHead(
  teamAIds: [string, string],
  teamBIds: [string, string],
  matches: Match[],
): HeadToHead {
  const keyA = teamKey(teamAIds[0], teamAIds[1]);
  const keyB = teamKey(teamBIds[0], teamBIds[1]);

  let teamAWins = 0;
  let teamBWins = 0;

  for (const m of matches) {
    const matchKeyA = teamKey(m.team_a_player_1_id, m.team_a_player_2_id);
    const matchKeyB = teamKey(m.team_b_player_1_id, m.team_b_player_2_id);

    const direct = matchKeyA === keyA && matchKeyB === keyB;
    const swapped = matchKeyA === keyB && matchKeyB === keyA;
    if (!direct && !swapped) continue;

    const matchTeamAWon = m.winning_team === "A";
    const ourTeamAWon = direct ? matchTeamAWon : !matchTeamAWon;
    if (ourTeamAWon) teamAWins++;
    else teamBWins++;
  }

  return { teamAWins, teamBWins, totalMatches: teamAWins + teamBWins };
}

export type TeamStats = {
  key: string;
  player_id_lo: string;
  player_id_hi: string;
  matchesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  combinedElo: number;
  currentStreak: number;
  currentLoseStreak: number;
  nameRow: TeamNameRow | null;
  /** The team's picture (#148); null without one, and always for viewers. */
  avatarPath?: string | null;
  rivals: { key: string; matchesPlayed: number; wins: number; losses: number }[];
  goals: GoalTally;
};

export function teamKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}:${idB}` : `${idB}:${idA}`;
}

// Team table ranking: most wins, then fewest losses, then higher combined Elo.
// Losses break the tie rather than win rate, which is 0 for every winless team
// and so left them in whatever order they arrived in.
export function compareTeamRank(a: TeamStats, b: TeamStats): number {
  return b.wins - a.wins || a.losses - b.losses || b.combinedElo - a.combinedElo;
}

// Players with `current_elo` swapped for their season rating while a season
// is in scope, so everything reading it (combined Elo, the team dialog's
// player cards) shows the same season the team's record comes from. Players
// without a row for that season keep their all-time rating.
export function playersWithSeasonElo(
  players: Player[],
  season: Season | null,
  playerSeasonStats: PlayerSeasonStats[] | undefined,
): Player[] {
  if (!season || !playerSeasonStats?.length) return players;
  const statsMap = new Map(
    playerSeasonStats
      .filter((s) => s.season_id === season.id)
      .map((s) => [s.player_id, s]),
  );
  return players.map((p) => {
    const s = statsMap.get(p.id);
    return s ? { ...p, current_elo: s.current_season_elo } : p;
  });
}

export function teamKeyParts(key: string): [string, string] {
  const idx = key.indexOf(":");
  return [key.slice(0, idx), key.slice(idx + 1)];
}

export function computeTeamStats(
  matches: Match[],
  players: Player[],
  teamNames: TeamNameRow[],
  teamAvatars: TeamAvatarRow[] = [],
): TeamStats[] {
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const nameMap = new Map(
    teamNames.map((r) => [teamKey(r.player_id_lo, r.player_id_hi), r]),
  );
  const avatarMap = new Map(
    teamAvatars.map((r) => [
      teamKey(r.player_id_lo, r.player_id_hi),
      r.avatar_path,
    ]),
  );

  // Sort chronologically so winHistory order is correct for streak computation
  const sortedMatches = [...matches].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );

  type Acc = {
    lo: string;
    hi: string;
    wins: number;
    losses: number;
    winHistory: boolean[];
    goals: GoalTally;
    opponents: Map<string, { played: number; wins: number; losses: number }>;
  };

  const acc = new Map<string, Acc>();

  const getOrCreate = (lo: string, hi: string): Acc => {
    const k = `${lo}:${hi}`;
    if (!acc.has(k)) {
      acc.set(k, { lo, hi, wins: 0, losses: 0, winHistory: [], goals: emptyGoalTally(), opponents: new Map() });
    }
    return acc.get(k)!;
  };

  for (const m of sortedMatches) {
    const a1 = m.team_a_player_1_id;
    const a2 = m.team_a_player_2_id;
    const b1 = m.team_b_player_1_id;
    const b2 = m.team_b_player_2_id;

    const aLo = a1 < a2 ? a1 : a2;
    const aHi = a1 < a2 ? a2 : a1;
    const bLo = b1 < b2 ? b1 : b2;
    const bHi = b1 < b2 ? b2 : b1;

    const teamA = getOrCreate(aLo, aHi);
    const teamB = getOrCreate(bLo, bHi);
    const kA = `${aLo}:${aHi}`;
    const kB = `${bLo}:${bHi}`;

    const aWon = m.winning_team === "A";
    if (aWon) { teamA.wins++; teamB.losses++; } else { teamB.wins++; teamA.losses++; }
    teamA.winHistory.push(aWon);
    addMatchGoals(teamA.goals, m, "A");
    addMatchGoals(teamB.goals, m, "B");
    teamB.winHistory.push(!aWon);

    const aVsB = teamA.opponents.get(kB) ?? { played: 0, wins: 0, losses: 0 };
    teamA.opponents.set(kB, { played: aVsB.played + 1, wins: aVsB.wins + (aWon ? 1 : 0), losses: aVsB.losses + (aWon ? 0 : 1) });

    const bVsA = teamB.opponents.get(kA) ?? { played: 0, wins: 0, losses: 0 };
    teamB.opponents.set(kA, { played: bVsA.played + 1, wins: bVsA.wins + (aWon ? 0 : 1), losses: bVsA.losses + (aWon ? 1 : 0) });
  }

  // Trailing run of consecutive matches with the given outcome (won/lost).
  // Only surfaced when it's at least 2 long, matching the badge threshold.
  const trailingStreak = (winHistory: boolean[], won: boolean): number => {
    let streak = 0;
    for (let i = winHistory.length - 1; i >= 0; i--) {
      if (winHistory[i] === won) streak++;
      else break;
    }
    return streak >= 2 ? streak : 0;
  };

  return Array.from(acc.entries())
    .map(([key, data]) => {
      const p1 = playerMap.get(data.lo);
      const p2 = playerMap.get(data.hi);
      const total = data.wins + data.losses;
      const rivals = [...data.opponents.entries()]
        .sort((a, b) => b[1].losses - a[1].losses || b[1].played - a[1].played)
        .slice(0, 3)
        .map(([k, r]) => ({ key: k, matchesPlayed: r.played, wins: r.wins, losses: r.losses }));

      return {
        key,
        player_id_lo: data.lo,
        player_id_hi: data.hi,
        matchesPlayed: total,
        wins: data.wins,
        losses: data.losses,
        winRate: total > 0 ? data.wins / total : 0,
        combinedElo: (p1?.current_elo ?? 0) + (p2?.current_elo ?? 0),
        currentStreak: trailingStreak(data.winHistory, true),
        currentLoseStreak: trailingStreak(data.winHistory, false),
        nameRow: nameMap.get(key) ?? null,
        avatarPath: avatarMap.get(key) ?? null,
        rivals,
        goals: data.goals,
      };
    })
    .sort((a, b) => b.combinedElo - a.combinedElo);
}

export function teamColor(team: TeamStats): string {
  return team.nameRow?.color ?? hslHex(hashHue(team.key), 0.7, 0.52);
}

// Looks up a saved team name for an arbitrary (unordered) pair of player IDs,
// e.g. for live-previewing the team name as players are picked in MatchForm.
// Returns null if the pair has no saved name (unlike getTeamDisplayName, which
// falls back to "Player A & Player B").
export function getTeamNameForPlayers(
  idA: string,
  idB: string,
  teamNames: TeamNameRow[],
): string | null {
  const key = teamKey(idA, idB);
  const row = teamNames.find((r) => teamKey(r.player_id_lo, r.player_id_hi) === key);
  return row?.name ?? null;
}

export function getTeamDisplayName(
  team: TeamStats,
  players: Player[],
): string {
  if (team.nameRow?.name) return team.nameRow.name;
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const p1 = playerMap.get(team.player_id_lo);
  const p2 = playerMap.get(team.player_id_hi);
  return `${p1?.name ?? "?"} & ${p2?.name ?? "?"}`;
}
