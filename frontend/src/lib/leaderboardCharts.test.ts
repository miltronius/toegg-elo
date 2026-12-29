import { describe, expect, it } from "vitest";
import {
  buildEloProgressionData,
  buildEloProgressionDataByDate,
  buildSnapshots,
  lastPointIndex,
} from "./leaderboardCharts";
import type { EloHistory, Player } from "./supabase";

const player = (id: string, name: string, elo: number, deleted_at: string | null = null): Player => ({
  id,
  name,
  current_elo: elo,
  matches_played: 3,
  wins: 0,
  losses: 0,
  created_at: "2026-01-01T00:00:00Z",
  anonymous_name: null,
  is_linked: false,
  deleted_at,
});

/** One player's row of a match: who, which match, when, from → to. */
const row = (player_id: string, match_id: string, created_at: string, from: number, to: number): EloHistory => ({
  id: `${match_id}-${player_id}`,
  player_id,
  match_id,
  season_id: "s1",
  elo_before: from,
  elo_after: to,
  elo_change: to - from,
  won: to > from,
  created_at,
});

// Ben plays the first match only, so from the second on his Elo is carried along.
const HISTORY = [
  row("ben", "m1", "2026-12-01T12:00:00Z", 1500, 1540),
  row("anna", "m1", "2026-12-01T12:00:00Z", 1500, 1460),
  row("anna", "m2", "2026-12-02T12:00:00Z", 1460, 1480),
  row("cara", "m2", "2026-12-02T12:00:00Z", 1500, 1490),
  row("anna", "m3", "2026-12-03T12:00:00Z", 1480, 1500),
  row("cara", "m3", "2026-12-03T12:00:00Z", 1490, 1470),
];
const ANNA = player("anna", "Anna", 1500);
const CARA = player("cara", "Cara", 1470);
const ben = (deleted_at: string | null) => player("ben", "Ben", 1540, deleted_at);
const DELETED = ben("2026-12-02T18:00:00Z");

const ranks = (players: Player[], id: string) =>
  buildSnapshots(players, HISTORY)
    .filter((s) => s.player_id === id)
    .map((s) => s.rank);

describe("a player who sits matches out", () => {
  it("keeps their last Elo and rank to the end", () => {
    const players = [ben(null), ANNA, CARA];
    expect(ranks(players, "ben")).toEqual([1, 1, 1]);
    expect(buildEloProgressionData(players, HISTORY).map((d) => d.Ben)).toEqual([1500, 1540, 1540, 1540]);
    expect(buildEloProgressionDataByDate(players, HISTORY).map((d) => d.Ben)).toEqual([1500, 1540, 1540, 1540]);
  });
});

describe("a deleted player", () => {
  const players = [DELETED, ANNA, CARA];

  it("leaves the rank graph at the deletion date, and the others move up", () => {
    expect(ranks(players, "ben")).toEqual([1, 1]);
    expect(ranks(players, "anna")).toEqual([2, 3, 1]);
    expect(ranks(players, "cara")).toEqual([2, 2]);
  });

  it("has no Elo after the deletion date", () => {
    expect(buildEloProgressionData(players, HISTORY).map((d) => d.Ben)).toEqual([1500, 1540, 1540, undefined]);
    expect(buildEloProgressionDataByDate(players, HISTORY).map((d) => d.Ben)).toEqual([1500, 1540, 1540, undefined]);
    expect(buildEloProgressionData(players, HISTORY, true).map((d) => d.Ben)).toEqual([1500, 1540, 1540, undefined]);
  });

  it("still has the day they were deleted on, if it began without them gone", () => {
    const history = [...HISTORY, row("anna", "m4", "2026-12-02T20:00:00Z", 1480, 1485)];
    const days = buildEloProgressionDataByDate(players, history);
    expect(days.map((d) => d.Ben)).toEqual([1500, 1540, 1540, undefined]);
  });

  it("isn't drawn at all when deleted before the first match", () => {
    const early = [ben("2026-11-30T00:00:00Z"), ANNA, CARA];
    expect(ranks(early, "ben")).toEqual([]);
    expect(buildEloProgressionData(early, HISTORY).every((d) => d.Ben === undefined)).toBe(true);
    expect(buildEloProgressionDataByDate(early, HISTORY).every((d) => d.Ben === undefined)).toBe(true);
  });
});

describe("where a line starts", () => {
  it("is the player's first match on the rank graph, ranked only among who has played", () => {
    const players = [ben(null), ANNA, CARA];
    const cara = buildSnapshots(players, HISTORY).filter((s) => s.player_id === "cara");
    expect(cara.map((s) => s.match_index)).toEqual([1, 2]);
    expect(cara.map((s) => s.rank)).toEqual([2, 3]);
    // The first match had Ben and Anna only, so Anna is second of two there.
    expect(ranks(players, "anna")).toEqual([2, 3, 2]);
  });

  it("is just before the player's first match, at their starting Elo", () => {
    const players = [ben(null), ANNA, CARA];
    expect(buildEloProgressionData(players, HISTORY).map((d) => d.Cara)).toEqual([undefined, 1500, 1490, 1470]);
    expect(buildEloProgressionDataByDate(players, HISTORY).map((d) => d.Cara)).toEqual([undefined, 1500, 1490, 1470]);
    expect(buildEloProgressionData(players, HISTORY, true).map((d) => d.Cara)).toEqual([undefined, 1500, 1490, 1470]);
  });

  it("isn't anywhere for a player without matches", () => {
    const newbie = player("new", "Newbie", 1500);
    expect(buildEloProgressionData([newbie, ANNA], HISTORY).every((d) => d.Newbie === undefined)).toBe(true);
    expect(buildEloProgressionDataByDate([newbie, ANNA], HISTORY).every((d) => d.Newbie === undefined)).toBe(true);
    expect(buildSnapshots([newbie, ANNA], HISTORY).some((s) => s.player_id === "new")).toBe(false);
  });
});

describe("the deletion date on the graph by date", () => {
  const labels = (data: Record<string, number | string>[]) => data.map((d) => d.label);
  const byDate = (players: Player[], history = HISTORY) =>
    buildEloProgressionDataByDate(players, history, false, "de-CH", "2026-12-10T12:00:00Z");

  it("gets a point of its own, and the line ends there", () => {
    // A gap in the matches: nobody played on 4 or 5 December.
    const history = [...HISTORY, row("anna", "m4", "2026-12-06T12:00:00Z", 1500, 1510)];
    const data = byDate([ben("2026-12-04T22:59:00Z"), ANNA, CARA], history);
    expect(labels(data)).toEqual(["Start", "01.12.2026", "02.12.2026", "03.12.2026", "04.12.2026", "06.12.2026"]);
    expect(data.map((d) => d.Ben)).toEqual([1500, 1540, 1540, 1540, 1540, undefined]);
    expect(data.map((d) => d.Anna)).toEqual([1500, 1460, 1480, 1500, 1500, 1510]);
  });

  it("is followed by the end of the scope when it's after the last match", () => {
    const data = byDate([ben("2026-12-05T22:59:00Z"), ANNA, CARA]);
    expect(labels(data)).toEqual(["Start", "01.12.2026", "02.12.2026", "03.12.2026", "05.12.2026", "10.12.2026"]);
    expect(data.map((d) => d.Ben)).toEqual([1500, 1540, 1540, 1540, 1540, undefined]);
    expect(data.map((d) => d.Cara)).toEqual([undefined, 1500, 1490, 1470, 1470, 1470]);
  });

  it("adds nothing when nobody charted was deleted", () => {
    expect(labels(byDate([ben(null), ANNA, CARA]))).toEqual(["Start", "01.12.2026", "02.12.2026", "03.12.2026"]);
  });

  it("adds nothing for a deletion after the scope ended", () => {
    const data = buildEloProgressionDataByDate(
      [ben("2026-12-20T12:00:00Z"), ANNA, CARA],
      HISTORY,
      false,
      "de-CH",
      "2026-12-10T12:00:00Z",
    );
    expect(labels(data)).toEqual(["Start", "01.12.2026", "02.12.2026", "03.12.2026"]);
    expect(data.map((d) => d.Ben)).toEqual([1500, 1540, 1540, 1540]);
  });
});

describe("lastPointIndex", () => {
  it("is where a line ends, for its name label", () => {
    const data = buildEloProgressionData([DELETED, ANNA, CARA], HISTORY);
    expect(lastPointIndex(data, "Ben")).toBe(2);
    expect(lastPointIndex(data, "Anna")).toBe(3);
    expect(lastPointIndex(data, "Nobody")).toBe(-1);
  });
});
