import { describe, expect, it } from "vitest";
import { filterMatches, matchHasPlayers } from "./matchFilter";
import type { Match } from "./supabase";

const match = (
  id: string,
  [a1, a2, b1, b2]: [string, string, string, string],
  seasonId: string | null = "s1",
): Match => ({
  id,
  team_a_player_1_id: a1,
  team_a_player_2_id: a2,
  team_b_player_1_id: b1,
  team_b_player_2_id: b2,
  winning_team: "A",
  team_a_games: 1,
  team_b_games: 0,
  games: null,
  season_id: seasonId,
  created_at: "2026-04-10T12:00:00Z",
});

const M1 = match("m1", ["a", "b", "c", "d"], "s1");
const M2 = match("m2", ["a", "c", "b", "e"], "s2");
const M3 = match("m3", ["e", "f", "c", "d"], "s2");

describe("matchHasPlayers", () => {
  it("keeps every match when nobody is picked", () => {
    expect(matchHasPlayers(M3, [])).toBe(true);
  });

  it("needs all picked players, on either side", () => {
    expect(matchHasPlayers(M1, ["a"])).toBe(true);
    expect(matchHasPlayers(M1, ["a", "d"])).toBe(true); // opponents
    expect(matchHasPlayers(M1, ["a", "b"])).toBe(true); // partners
    expect(matchHasPlayers(M1, ["a", "e"])).toBe(false);
  });
});

describe("filterMatches", () => {
  const all = [M1, M2, M3];

  it("narrows by players, keeping order", () => {
    expect(filterMatches(all, ["c"]).map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(filterMatches(all, ["a", "c"]).map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(filterMatches(all, ["a", "f"])).toEqual([]);
  });

  it("narrows by season, and by both", () => {
    expect(filterMatches(all, [], "s2").map((m) => m.id)).toEqual(["m2", "m3"]);
    expect(filterMatches(all, ["a"], "s2").map((m) => m.id)).toEqual(["m2"]);
    expect(filterMatches(all, [], null)).toEqual(all);
  });
});
