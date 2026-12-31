import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildAchievementStatuses,
  computeAchievementsForPlayer,
  computeRarityMap,
  recomputeAllAchievements,
  type PlayerAchievementRow,
} from "./achievements";
import type { Match, Player, EloHistory } from "./supabase";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePlayer(id = "p1"): Player {
  return {
    id,
    name: "Test",
    current_elo: 1500,
    matches_played: 0,
    wins: 0,
    losses: 0,
    created_at: "",
    anonymous_name: null,
    is_linked: false,
    deleted_at: null,
  };
}

let matchCounter = 0;
function makeMatch(overrides: Partial<Match> = {}): Match {
  const base: Omit<Match, "team_a_games" | "team_b_games" | "games"> = {
    id: `m${++matchCounter}`,
    team_a_player_1_id: "p1",
    team_a_player_2_id: "p2",
    team_b_player_1_id: "p3",
    team_b_player_2_id: "p4",
    winning_team: "A",
    season_id: "s1",
    created_at: "2024-01-15T10:00:00Z", // Monday
    ...overrides,
  };
  // Default to the legacy shape: a 1-0 series with no per-game detail.
  return {
    team_a_games: base.winning_team === "A" ? 1 : 0,
    team_b_games: base.winning_team === "B" ? 1 : 0,
    games: null,
    ...base,
    ...overrides,
  };
}

// Returns a UTC ISO string for the given weekday offset from a known Monday (2024-01-15)
// 0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat, 6=Sun
function onDay(offsetFromMonday: number, hour = 10): string {
  const base = new Date("2024-01-15T00:00:00Z"); // Monday
  base.setUTCDate(base.getUTCDate() + offsetFromMonday);
  base.setUTCHours(hour);
  return base.toISOString();
}

// ---------------------------------------------------------------------------
// all_weekdays (Week Warrior)
// ---------------------------------------------------------------------------

describe("all_weekdays achievement", () => {
  it("unlocks when player has played on all 5 workdays", () => {
    const matches = [
      makeMatch({ id: "w1", created_at: onDay(0) }), // Mon
      makeMatch({ id: "w2", created_at: onDay(1) }), // Tue
      makeMatch({ id: "w3", created_at: onDay(2) }), // Wed
      makeMatch({ id: "w4", created_at: onDay(3) }), // Thu
      makeMatch({ id: "w5", created_at: onDay(4) }), // Fri
    ];
    const result = computeAchievementsForPlayer("p1", makePlayer(), matches);
    expect(
      result.find((a) => a.achievementId === "all_weekdays"),
    ).toBeDefined();
  });

  it("does not unlock with only 4 workdays", () => {
    const matches = [
      makeMatch({ id: "d1", created_at: onDay(0) }), // Mon
      makeMatch({ id: "d2", created_at: onDay(1) }), // Tue
      makeMatch({ id: "d3", created_at: onDay(2) }), // Wed
      makeMatch({ id: "d4", created_at: onDay(3) }), // Thu
    ];
    const result = computeAchievementsForPlayer("p1", makePlayer(), matches);
    expect(
      result.find((a) => a.achievementId === "all_weekdays"),
    ).toBeUndefined();
  });

  it("does not unlock with 5 matches all on the same day", () => {
    const matches = [
      makeMatch({ id: "s1", created_at: onDay(0, 9) }),
      makeMatch({ id: "s2", created_at: onDay(0, 10) }),
      makeMatch({ id: "s3", created_at: onDay(0, 11) }),
      makeMatch({ id: "s4", created_at: onDay(0, 12) }),
      makeMatch({ id: "s5", created_at: onDay(0, 13) }),
    ];
    const result = computeAchievementsForPlayer("p1", makePlayer(), matches);
    expect(
      result.find((a) => a.achievementId === "all_weekdays"),
    ).toBeUndefined();
  });

  it("weekend matches do not count toward the 5 workdays", () => {
    const matches = [
      makeMatch({ id: "we1", created_at: onDay(0) }), // Mon
      makeMatch({ id: "we2", created_at: onDay(1) }), // Tue
      makeMatch({ id: "we3", created_at: onDay(2) }), // Wed
      makeMatch({ id: "we4", created_at: onDay(3) }), // Thu
      makeMatch({ id: "we5", created_at: onDay(5) }), // Sat - should not count
      makeMatch({ id: "we6", created_at: onDay(6) }), // Sun - should not count
    ];
    const result = computeAchievementsForPlayer("p1", makePlayer(), matches);
    expect(
      result.find((a) => a.achievementId === "all_weekdays"),
    ).toBeUndefined();
  });

  it("unlocks when 5th workday is reached even if weekends were played too", () => {
    const matches = [
      makeMatch({ id: "mx1", created_at: onDay(0) }), // Mon
      makeMatch({ id: "mx2", created_at: onDay(1) }), // Tue
      makeMatch({ id: "mx3", created_at: onDay(5) }), // Sat (ignored)
      makeMatch({ id: "mx4", created_at: onDay(2) }), // Wed
      makeMatch({ id: "mx5", created_at: onDay(3) }), // Thu
      makeMatch({ id: "mx6", created_at: onDay(4) }), // Fri - completes all 5
    ];
    const result = computeAchievementsForPlayer("p1", makePlayer(), matches);
    const achievement = result.find((a) => a.achievementId === "all_weekdays");
    expect(achievement).toBeDefined();
    // unlockedAt should be the Friday match
    expect(achievement!.unlockedAt.getUTCDay()).toBe(5); // Friday
  });

  it("unlockedAt is the match that completed the 5th unique workday", () => {
    const fridayDate = onDay(4); // Friday
    const matches = [
      makeMatch({ id: "u1", created_at: onDay(0) }),
      makeMatch({ id: "u2", created_at: onDay(1) }),
      makeMatch({ id: "u3", created_at: onDay(2) }),
      makeMatch({ id: "u4", created_at: onDay(3) }),
      makeMatch({ id: "u5", created_at: fridayDate }),
    ];
    const result = computeAchievementsForPlayer("p1", makePlayer(), matches);
    const achievement = result.find((a) => a.achievementId === "all_weekdays");
    expect(achievement?.unlockedAt.toISOString()).toBe(fridayDate);
  });
});

// ---------------------------------------------------------------------------
// Helpers for the new achievement families
// ---------------------------------------------------------------------------

let eloCounter = 0;
function makeElo(overrides: Partial<EloHistory> = {}): EloHistory {
  return {
    id: `e${++eloCounter}`,
    player_id: "p1",
    match_id: null,
    season_id: "s1",
    elo_before: 1500,
    elo_after: 1500,
    elo_change: 0,
    won: null,
    created_at: "2024-01-15T10:00:00Z",
    ...overrides,
  };
}

function makeRoster(ids: string[]): Player[] {
  return ids.map((id) => makePlayer(id));
}

// p1 sits in team A by default, so winning_team "A" is a win for p1.
function p1Win(seq: number): Match {
  return makeMatch({
    id: `w${seq}`,
    winning_team: "A",
    created_at: onDay(0, seq),
  });
}
function p1Loss(seq: number): Match {
  return makeMatch({
    id: `l${seq}`,
    winning_team: "B",
    created_at: onDay(0, seq),
  });
}

// ---------------------------------------------------------------------------
// Win / loss streaks
// ---------------------------------------------------------------------------

describe("win streak achievements", () => {
  it("unlocks Unstoppable on 3 consecutive wins", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Win(1),
      p1Win(2),
      p1Win(3),
    ]);
    expect(r.find((a) => a.achievementId === "streak_win_3")).toBeDefined();
    expect(r.find((a) => a.achievementId === "streak_win_5")).toBeUndefined();
  });

  it("does not unlock when the streak is broken before 3", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Win(1),
      p1Win(2),
      p1Loss(3),
      p1Win(4),
    ]);
    expect(r.find((a) => a.achievementId === "streak_win_3")).toBeUndefined();
  });

  it("unlocks Can't Stop Winning at 5 and dates tier 3 at the 3rd win", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Win(1),
      p1Win(2),
      p1Win(3),
      p1Win(4),
      p1Win(5),
    ]);
    expect(r.find((a) => a.achievementId === "streak_win_5")).toBeDefined();
    const tier3 = r.find((a) => a.achievementId === "streak_win_3");
    expect(tier3!.unlockedAt.toISOString()).toBe(onDay(0, 3));
  });
});

describe("loss streak achievements", () => {
  it("unlocks Rough Patch on 3 consecutive losses", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Loss(1),
      p1Loss(2),
      p1Loss(3),
    ]);
    expect(r.find((a) => a.achievementId === "streak_loss_3")).toBeDefined();
  });

  it("does not unlock on a 2-loss streak", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Loss(1),
      p1Loss(2),
    ]);
    expect(r.find((a) => a.achievementId === "streak_loss_3")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Comeback Kid
// ---------------------------------------------------------------------------

describe("comeback_kid achievement", () => {
  it("unlocks on a win that ends a 3+ loss streak, dated at that win", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Loss(1),
      p1Loss(2),
      p1Loss(3),
      p1Win(4),
    ]);
    const c = r.find((a) => a.achievementId === "comeback_kid");
    expect(c).toBeDefined();
    expect(c!.unlockedAt.toISOString()).toBe(onDay(0, 4));
  });

  it("does not unlock after only a 2-loss streak", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Loss(1),
      p1Loss(2),
      p1Win(3),
    ]);
    expect(r.find((a) => a.achievementId === "comeback_kid")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Punching Bag (3 consecutive wins vs the same opponent)
// ---------------------------------------------------------------------------

describe("punching_bag achievement", () => {
  it("unlocks on 3 consecutive wins vs the same opponent", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Win(1),
      p1Win(2),
      p1Win(3),
    ]);
    const pb = r.find((a) => a.achievementId === "punching_bag");
    expect(pb).toBeDefined();
    expect(pb!.meta?.opponentId).toBe("p3");
  });

  it("resets when a meeting is lost", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Win(1),
      p1Win(2),
      p1Loss(3),
      p1Win(4),
    ]);
    expect(r.find((a) => a.achievementId === "punching_bag")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Teams (distinct partners)
// ---------------------------------------------------------------------------

describe("teams achievements", () => {
  it("does not unlock Pairing Up after a single match with a partner", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      makeMatch({ id: "t1" }),
    ]);
    expect(r.find((a) => a.achievementId === "teams_1")).toBeUndefined();
  });

  it("unlocks Pairing Up after teaming with the same partner twice", () => {
    const matches = [
      makeMatch({
        id: "t1",
        created_at: onDay(0, 1),
        team_a_player_2_id: "p2",
      }),
      makeMatch({
        id: "t2",
        created_at: onDay(0, 2),
        team_a_player_2_id: "p2",
      }),
    ];
    const r = computeAchievementsForPlayer("p1", makePlayer(), matches);
    expect(r.find((a) => a.achievementId === "teams_1")).toBeDefined();
  });

  it("counts a partner only once no matter how many matches they share", () => {
    const matches = Array.from({ length: 10 }, (_, i) =>
      makeMatch({
        id: `t${i}`,
        created_at: onDay(0, i),
        team_a_player_2_id: "p2",
      }),
    );
    const r = computeAchievementsForPlayer("p1", makePlayer(), matches);
    // One partner played 10 times is still a single team, not 10.
    expect(r.find((a) => a.achievementId === "teams_1")).toBeDefined();
    expect(r.find((a) => a.achievementId === "teams_3")).toBeUndefined();
  });

  it("unlocks Team Player with 3 partners played twice each", () => {
    const matches = [
      makeMatch({
        id: "tA1",
        created_at: onDay(0, 1),
        team_a_player_2_id: "p2",
      }),
      makeMatch({
        id: "tA2",
        created_at: onDay(0, 2),
        team_a_player_2_id: "p2",
      }),
      makeMatch({
        id: "tB1",
        created_at: onDay(0, 3),
        team_a_player_2_id: "p5",
      }),
      makeMatch({
        id: "tB2",
        created_at: onDay(0, 4),
        team_a_player_2_id: "p5",
      }),
      makeMatch({
        id: "tC1",
        created_at: onDay(0, 5),
        team_a_player_2_id: "p6",
      }),
      makeMatch({
        id: "tC2",
        created_at: onDay(0, 6),
        team_a_player_2_id: "p6",
      }),
    ];
    const r = computeAchievementsForPlayer("p1", makePlayer(), matches);
    expect(r.find((a) => a.achievementId === "teams_3")).toBeDefined();
    expect(r.find((a) => a.achievementId === "teams_10")).toBeUndefined();
  });

  it("does not unlock Team Player when partners are each played only once", () => {
    const matches = [
      makeMatch({
        id: "tA",
        created_at: onDay(0, 1),
        team_a_player_2_id: "p2",
      }),
      makeMatch({
        id: "tB",
        created_at: onDay(0, 2),
        team_a_player_2_id: "p5",
      }),
      makeMatch({
        id: "tC",
        created_at: onDay(0, 3),
        team_a_player_2_id: "p6",
      }),
    ];
    const r = computeAchievementsForPlayer("p1", makePlayer(), matches);
    expect(r.find((a) => a.achievementId === "teams_3")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// World Tour / Nemesis of All (breadth across the roster)
// ---------------------------------------------------------------------------

describe("world_tour and nemesis_of_all achievements", () => {
  const roster = makeRoster(["p1", "p2", "p3", "p4"]);
  // m1: p1+p2 beat p3+p4 → faces/beats p3,p4
  // m2: p1+p3 beat p2+p4 → faces/beats p2,p4 → all others covered
  const matches = [
    makeMatch({ id: "wt1", created_at: onDay(0, 1) }),
    makeMatch({
      id: "wt2",
      created_at: onDay(0, 2),
      team_a_player_2_id: "p3",
      team_b_player_1_id: "p2",
      team_b_player_2_id: "p4",
    }),
  ];

  it("unlocks World Tour after facing every other player", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), matches, roster);
    expect(r.find((a) => a.achievementId === "world_tour")).toBeDefined();
  });

  it("unlocks Nemesis of All after beating every other player", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), matches, roster);
    expect(r.find((a) => a.achievementId === "nemesis_of_all")).toBeDefined();
  });

  it("does not unlock without a roster of at least 4", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), matches);
    expect(r.find((a) => a.achievementId === "world_tour")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// ELO day-swings (To The Moon / Rock Bottom)
// ---------------------------------------------------------------------------

describe("to_the_moon and rock_bottom achievements", () => {
  it("unlocks To The Moon when a single day nets +100", () => {
    const elo = [
      makeElo({ elo_change: 60, created_at: onDay(0, 1) }),
      makeElo({ elo_change: 50, created_at: onDay(0, 2) }),
    ];
    const r = computeAchievementsForPlayer("p1", makePlayer(), [], [], elo);
    expect(r.find((a) => a.achievementId === "to_the_moon")).toBeDefined();
  });

  it("unlocks Rock Bottom when a single day nets -75 or worse", () => {
    const elo = [
      makeElo({ elo_change: -40, created_at: onDay(0, 1) }),
      makeElo({ elo_change: -40, created_at: onDay(0, 2) }),
    ];
    const r = computeAchievementsForPlayer("p1", makePlayer(), [], [], elo);
    expect(r.find((a) => a.achievementId === "rock_bottom")).toBeDefined();
  });

  it("does not combine gains across different days", () => {
    const elo = [
      makeElo({ elo_change: 60, created_at: onDay(0, 1) }),
      makeElo({ elo_change: 60, created_at: onDay(1, 1) }),
    ];
    const r = computeAchievementsForPlayer("p1", makePlayer(), [], [], elo);
    expect(r.find((a) => a.achievementId === "to_the_moon")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Carrying Hard / Deadweight (partner ELO gap on a win)
// ---------------------------------------------------------------------------

describe("carrying_hard and deadweight achievements", () => {
  // The gap is measured on SEASON ELO, which normalizes both players to 1500 at
  // their first match of the season. A baseline match (both at 1500) sets that
  // start; the gap then opens up on the later target match.
  it("unlocks Carrying Hard when the partner is 200+ below (season ELO)", () => {
    const matches = [
      makeMatch({ id: "cw0", winning_team: "A", created_at: onDay(0, 1) }),
      makeMatch({ id: "cw1", winning_team: "A", created_at: onDay(0, 2) }),
    ];
    const elo = [
      makeElo({
        match_id: "cw0",
        player_id: "p1",
        elo_before: 1500,
        created_at: onDay(0, 1),
      }),
      makeElo({
        match_id: "cw0",
        player_id: "p2",
        elo_before: 1500,
        created_at: onDay(0, 1),
      }),
      // p1 climbed +200 in season ELO, p2 stayed flat → 200 gap
      makeElo({
        match_id: "cw1",
        player_id: "p1",
        elo_before: 1700,
        created_at: onDay(0, 2),
      }),
      makeElo({
        match_id: "cw1",
        player_id: "p2",
        elo_before: 1500,
        created_at: onDay(0, 2),
      }),
    ];
    const r = computeAchievementsForPlayer(
      "p1",
      makePlayer(),
      matches,
      [],
      elo,
    );
    const ch = r.find((a) => a.achievementId === "carrying_hard");
    expect(ch).toBeDefined();
    expect(ch!.meta?.partnerId).toBe("p2");
  });

  it("unlocks Deadweight when the partner is 200+ above (season ELO)", () => {
    const matches = [
      makeMatch({ id: "cw0", winning_team: "A", created_at: onDay(0, 1) }),
      makeMatch({ id: "cw1", winning_team: "A", created_at: onDay(0, 2) }),
    ];
    const elo = [
      makeElo({
        match_id: "cw0",
        player_id: "p1",
        elo_before: 1500,
        created_at: onDay(0, 1),
      }),
      makeElo({
        match_id: "cw0",
        player_id: "p2",
        elo_before: 1500,
        created_at: onDay(0, 1),
      }),
      // p2 climbed +200 in season ELO, p1 stayed flat → partner 200 above
      makeElo({
        match_id: "cw1",
        player_id: "p1",
        elo_before: 1500,
        created_at: onDay(0, 2),
      }),
      makeElo({
        match_id: "cw1",
        player_id: "p2",
        elo_before: 1700,
        created_at: onDay(0, 2),
      }),
    ];
    const r = computeAchievementsForPlayer(
      "p1",
      makePlayer(),
      matches,
      [],
      elo,
    );
    expect(r.find((a) => a.achievementId === "deadweight")).toBeDefined();
  });

  it("uses season ELO, not all-time, so a big all-time gap on a first season match does not count", () => {
    // Single match of the season: both players normalize to 1500 regardless of
    // their all-time ELO, so there is no season-ELO gap.
    const matches = [
      makeMatch({ id: "cw1", winning_team: "A", created_at: onDay(0, 1) }),
    ];
    const elo = [
      makeElo({
        match_id: "cw1",
        player_id: "p1",
        elo_before: 1600,
        created_at: onDay(0, 1),
      }),
      makeElo({
        match_id: "cw1",
        player_id: "p2",
        elo_before: 1390,
        created_at: onDay(0, 1),
      }),
    ];
    const r = computeAchievementsForPlayer(
      "p1",
      makePlayer(),
      matches,
      [],
      elo,
    );
    expect(r.find((a) => a.achievementId === "carrying_hard")).toBeUndefined();
    expect(r.find((a) => a.achievementId === "deadweight")).toBeUndefined();
  });

  it("does not unlock on a loss even with a big season gap", () => {
    const matches = [
      makeMatch({ id: "cl0", winning_team: "B", created_at: onDay(0, 1) }),
      makeMatch({ id: "cl1", winning_team: "B", created_at: onDay(0, 2) }),
    ];
    const elo = [
      makeElo({
        match_id: "cl0",
        player_id: "p1",
        elo_before: 1500,
        created_at: onDay(0, 1),
      }),
      makeElo({
        match_id: "cl0",
        player_id: "p2",
        elo_before: 1500,
        created_at: onDay(0, 1),
      }),
      makeElo({
        match_id: "cl1",
        player_id: "p1",
        elo_before: 1700,
        created_at: onDay(0, 2),
      }),
      makeElo({
        match_id: "cl1",
        player_id: "p2",
        elo_before: 1500,
        created_at: onDay(0, 2),
      }),
    ];
    const r = computeAchievementsForPlayer(
      "p1",
      makePlayer(),
      matches,
      [],
      elo,
    );
    expect(r.find((a) => a.achievementId === "carrying_hard")).toBeUndefined();
    expect(r.find((a) => a.achievementId === "deadweight")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Party Pooper (end an opponent's 3+ win streak)
// ---------------------------------------------------------------------------

describe("party_pooper achievement", () => {
  // p1Loss = team B wins, so the opponents p3/p4 rack up the wins.
  it("unlocks when beating an opponent who came in on a 3-win streak", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Loss(1),
      p1Loss(2),
      p1Loss(3),
      p1Win(4),
    ]);
    const pp = r.find((a) => a.achievementId === "party_pooper");
    expect(pp).toBeDefined();
    expect(pp!.meta?.opponentId).toBe("p3");
    expect(pp!.unlockedAt.toISOString()).toBe(onDay(0, 4));
  });

  it("does not unlock when the opponent's streak was only 2", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Loss(1),
      p1Loss(2),
      p1Win(3),
    ]);
    expect(r.find((a) => a.achievementId === "party_pooper")).toBeUndefined();
  });

  it("does not unlock if you lose to the streaking opponent", () => {
    const r = computeAchievementsForPlayer("p1", makePlayer(), [
      p1Loss(1),
      p1Loss(2),
      p1Loss(3),
      p1Loss(4),
    ]);
    expect(r.find((a) => a.achievementId === "party_pooper")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// recomputeAllAchievements - links handed in up front
// ---------------------------------------------------------------------------

describe("recomputeAllAchievements with pre-read inputs", () => {
  it("uses the inputs it is given instead of reading them", async () => {
    // The admin recompute deletes every row before rebuilding, so it reads
    // links, seasons and standings first and hands them in: a failing read
    // then aborts before anything is deleted, rather than after.
    const upserted: {
      player_id: string;
      achievement_id: string;
      season_id: string | null;
    }[] = [];
    let conflictTarget = "";
    const client = {
      from: (table: string) => {
        if (
          [
            "player_accounts",
            "seasons",
            "player_season_stats",
            "season_award_results",
            "season_award_voters",
          ].includes(table)
        ) {
          throw new Error(`${table} must not be read`);
        }
        if (table === "elo_history") {
          // Read in pages: select().order().order().range()
          const query = {
            select: () => query,
            order: () => query,
            range: async () => ({ data: [], error: null }),
          };
          return query;
        }
        return {
          upsert: async (
            rows: typeof upserted,
            opts: { onConflict: string },
          ) => {
            upserted.push(...rows);
            conflictTarget = opts.onConflict;
            return { error: null };
          },
        };
      },
    } as unknown as SupabaseClient;

    const players = ["p1", "p2", "p3", "p4", "p5"].map(makePlayer);
    await recomputeAllAchievements(client, players, [], {
      links: [{ player_id: "p1", linked_at: "2026-09-20T10:00:00Z" }],
      seasons: [
        {
          id: "s1",
          number: 1,
          started_at: "2026-05-30T00:00:00Z",
          ended_at: "2026-08-03T00:00:00Z",
          awards_finalized_at: "2026-08-10T12:00:00Z",
        },
      ],
      seasonStats: players.map((p, i) => ({
        player_id: p.id,
        season_id: "s1",
        current_season_elo: 1700 - i * 50,
        wins: 3,
        losses: 0,
      })),
      awardResults: [{ season_id: "s1", award_id: "award_fun", player_id: "p2", is_winner: true }],
      awardVoters: [{ season_id: "s1", player_id: "p3", first_voted_at: "2026-08-01T09:00:00Z" }],
    });

    expect(conflictTarget).toBe("player_id,achievement_id,season_id");
    expect(upserted).toContainEqual(
      expect.objectContaining({
        player_id: "p1",
        achievement_id: "linked_account",
        season_id: null,
      }),
    );
    expect(upserted).toContainEqual(
      expect.objectContaining({
        player_id: "p1",
        achievement_id: "season_top_1",
        season_id: "s1",
        unlocked_at: "2026-08-03T00:00:00.000Z",
      }),
    );
    // An award win, dated when the votes were counted.
    expect(upserted).toContainEqual(
      expect.objectContaining({
        player_id: "p2",
        achievement_id: "award_fun",
        season_id: "s1",
        unlocked_at: "2026-08-10T12:00:00.000Z",
      }),
    );
    // Democracy!, dated by the first pick - the ballot itself is long gone.
    expect(upserted).toContainEqual(
      expect.objectContaining({
        player_id: "p3",
        achievement_id: "democracy",
        season_id: "s1",
        unlocked_at: "2026-08-01T09:00:00.000Z",
      }),
    );
  });
});

describe("repeated per-season achievements", () => {
  const row = (
    player_id: string,
    achievement_id: PlayerAchievementRow["achievement_id"],
    season_id: string | null,
    unlocked_at: string,
  ): PlayerAchievementRow => ({
    id: `${player_id}-${achievement_id}-${season_id}`,
    player_id,
    achievement_id,
    season_id,
    unlocked_at,
    meta: null,
  });

  it("rarity counts players holding it, not rows", () => {
    const rows = [
      row("p1", "season_top_1", "s1", "2026-04-04T00:00:00Z"),
      row("p1", "season_top_1", "s2", "2026-05-30T00:00:00Z"),
      row("p2", "win_1", null, "2026-01-01T00:00:00Z"),
    ];
    const rarity = computeRarityMap(rows, 4);
    expect(rarity.get("season_top_1")).toBe(25);
    expect(rarity.get("win_1")).toBe(25);
  });

  it("groups one id into a single status with its count and seasons", () => {
    const rows = [
      row("p1", "season_top_1", "s2", "2026-05-30T00:00:00Z"),
      row("p1", "season_top_1", "s1", "2026-04-04T00:00:00Z"),
      row("p1", "win_1", null, "2026-01-01T00:00:00Z"),
    ];
    const statuses = buildAchievementStatuses("p1", makePlayer("p1"), [makePlayer("p1")], [], rows);
    const champ = statuses.find((s) => s.definition.id === "season_top_1")!;
    expect(champ.unlocked).toBe(true);
    expect(champ.count).toBe(2);
    expect(champ.seasonIds).toEqual(["s1", "s2"]);
    // The latest unlock, so "by date" surfaces a fresh placement.
    expect(champ.unlockedAt).toEqual(new Date("2026-05-30T00:00:00Z"));
    const win = statuses.find((s) => s.definition.id === "win_1")!;
    expect(win.count).toBe(1);
    expect(win.seasonIds).toEqual([]);
    const locked = statuses.find((s) => s.definition.id === "season_top_2")!;
    expect(locked.count).toBe(0);
  });

  it("shows Democracy! once per season voted, under Season Awards", () => {
    const rows = [
      row("p1", "democracy", "s1", "2026-08-01T09:00:00Z"),
      row("p1", "democracy", "s2", "2026-10-01T09:00:00Z"),
    ];
    const statuses = buildAchievementStatuses("p1", makePlayer("p1"), [makePlayer("p1")], [], rows);
    const democracy = statuses.find((s) => s.definition.id === "democracy")!;
    expect(democracy.definition.category).toBe("awards");
    expect(democracy.count).toBe(2);
    expect(democracy.seasonIds).toEqual(["s1", "s2"]);
  });
});
