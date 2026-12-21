import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MatchHistory } from "./MatchHistory";

vi.mock("../contexts/AuthContext", () => ({
  useMe: () => ({ role: "user", myPlayerId: null }),
}));
import type { Match, Player, Season } from "../lib/supabase";

const player = (id: string, name: string): Player => ({
  id,
  name,
  current_elo: 1500,
  matches_played: 0,
  wins: 0,
  losses: 0,
  created_at: "2026-01-01T00:00:00Z",
  anonymous_name: null,
  is_linked: false,
});
const PLAYERS = [
  player("a", "Anna"),
  player("b", "Ben"),
  player("c", "Carla"),
  player("d", "Dario"),
  player("e", "Emil"),
];

const season = (id: string, number: number, name: string): Season => ({
  id,
  number,
  name,
  k_factor: 48,
  partner_weight: 0.25,
  inactivity_penalty_percent: 0,
  started_at: "2026-04-04T10:00:00Z",
  ended_at: null,
  is_active: number === 2,
  created_at: "2026-04-04T10:00:00Z",
});
const SEASONS = [season("s1", 1, "Spring"), season("s2", 2, "Summer")];

const match = (
  id: string,
  ids: [string, string, string, string],
  seasonId: string,
  teamAGames: number,
): Match => ({
  id,
  team_a_player_1_id: ids[0],
  team_a_player_2_id: ids[1],
  team_b_player_1_id: ids[2],
  team_b_player_2_id: ids[3],
  winning_team: "A",
  team_a_games: teamAGames,
  team_b_games: 0,
  games: [],
  season_id: seasonId,
  created_at: "2026-07-01T12:00:00Z",
});
// Newest first, as App passes them; the tally tells them apart on screen.
const MATCHES = [
  match("m3", ["e", "b", "c", "d"], "s2", 3),
  match("m2", ["a", "b", "c", "d"], "s2", 2),
  match("m1", ["a", "c", "b", "e"], "s1", 1),
];

const tallies = () =>
  [...document.querySelectorAll(".tabular-nums.text-lg")].map((el) => el.textContent);

function renderHistory(props: Partial<Parameters<typeof MatchHistory>[0]> = {}) {
  render(
    <MatchHistory
      matches={MATCHES}
      players={PLAYERS}
      eloHistory={new Map()}
      seasons={SEASONS}
      {...props}
    />,
  );
}

const playerBox = () => screen.getByPlaceholderText(/(Filter by|Add) player/);

async function pick(name: string) {
  const user = userEvent.setup();
  await user.click(playerBox());
  await user.click(screen.getByRole("option", { name: new RegExp(name) }));
  return user;
}

describe("MatchHistory filters", () => {
  it("shows every match unfiltered", () => {
    renderHistory();
    expect(tallies()).toEqual(["3 - 0", "2 - 0", "1 - 0"]);
    expect(screen.queryByText(/of 3 matches/)).not.toBeInTheDocument();
  });

  it("narrows to matches with all picked players", async () => {
    renderHistory();
    await pick("Anna");
    expect(tallies()).toEqual(["2 - 0", "1 - 0"]);
    expect(screen.getByText("2 of 3 matches")).toBeInTheDocument();
    await pick("Dario");
    expect(tallies()).toEqual(["2 - 0"]);
    expect(screen.getByText("Matches with all of them")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove Anna from the filter" }));
    expect(tallies()).toEqual(["3 - 0", "2 - 0"]);
  });

  it("narrows by season, together with players", async () => {
    renderHistory();
    const user = userEvent.setup();
    await user.selectOptions(screen.getByRole("combobox", { name: "Season" }), "s2");
    expect(tallies()).toEqual(["3 - 0", "2 - 0"]);
    await user.click(playerBox());
    await user.click(screen.getByRole("option", { name: /Anna/ }));
    expect(tallies()).toEqual(["2 - 0"]);
  });

  it("says so when nothing matches", async () => {
    renderHistory({ matches: MATCHES.slice(1) });
    const user = userEvent.setup();
    await user.selectOptions(screen.getByRole("combobox", { name: "Season" }), "s1");
    await user.click(playerBox());
    await user.click(screen.getByRole("option", { name: /Dario/ }));
    expect(screen.getByText("No matches for this filter.")).toBeInTheDocument();
  });

  it("offers delete only on the newest match overall, even when filtered out", async () => {
    renderHistory({ isAdmin: true, onDeleteMatch: vi.fn() });
    const cards = () => [...document.querySelectorAll(".hover\\:shadow-md")];
    expect(within(cards()[0] as HTMLElement).getByRole("button", { name: "Delete" })).toBeInTheDocument();
    await pick("Anna");
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });
});
