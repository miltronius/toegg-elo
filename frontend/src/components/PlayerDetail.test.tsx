import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlayerDetail } from "./PlayerDetail";
import type { Player } from "../lib/supabase";

const { updatePlayerName, updatePlayerAnonymousName } = vi.hoisted(() => ({
  updatePlayerName: vi.fn(),
  updatePlayerAnonymousName: vi.fn(),
}));
vi.mock("../lib/supabase", () => ({
  claimPlayer: vi.fn(),
  updatePlayerName,
  updatePlayerAnonymousName,
}));
vi.mock("../contexts/AuthContext", () => ({
  useMe: () => ({ role: "user", myPlayerId: null }),
}));

const ANNA: Player = {
  id: "p1",
  name: "Anna",
  anonymous_name: "Mozart",
  current_elo: 1500,
  matches_played: 0,
  wins: 0,
  losses: 0,
  created_at: "2026-01-01T00:00:00Z",
  is_linked: false,
  deleted_at: null,
};

const show = (player = ANNA) =>
  render(
    <PlayerDetail
      player={player}
      players={[ANNA]}
      matches={[]}
      allAchievementRows={[]}
      eloHistory={[]}
      seasons={[]}
      selectedSeason={null}
      onSeasonSelect={vi.fn()}
      playerSeasonStats={[]}
      onClose={vi.fn()}
    />,
  );

describe("PlayerDetail - a refused rename", () => {
  // What supabase-js throws is a plain object, not an Error.
  const refusal = { message: "player_already_linked" };
  const alert = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("alert", alert);
    alert.mockReset();
    updatePlayerName.mockReset().mockRejectedValue(refusal);
    updatePlayerAnonymousName.mockReset().mockRejectedValue(refusal);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("says why the name wasn't changed", async () => {
    show();
    await userEvent.click(screen.getByRole("heading", { name: "Anna" }));
    const input = screen.getByDisplayValue("Anna");
    await userEvent.clear(input);
    await userEvent.type(input, "Eve{Enter}");
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        expect.stringContaining("Someone has already claimed this player."),
      ),
    );
    expect(updatePlayerName).toHaveBeenCalledWith("p1", "Eve");
  });

  it("says why the anonymous name wasn't changed", async () => {
    show();
    await userEvent.click(screen.getByText(/Mozart/));
    const input = screen.getByDisplayValue("Mozart");
    await userEvent.clear(input);
    await userEvent.type(input, "Bach{Enter}");
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        expect.stringContaining("Someone has already claimed this player."),
      ),
    );
    expect(updatePlayerAnonymousName).toHaveBeenCalledWith("p1", "Bach");
  });

  it("keeps the generic message for anything unexpected", async () => {
    updatePlayerName.mockRejectedValue({ message: "duplicate key value" });
    show();
    await userEvent.click(screen.getByRole("heading", { name: "Anna" }));
    await userEvent.type(screen.getByDisplayValue("Anna"), "!{Enter}");
    await waitFor(() => expect(alert).toHaveBeenCalledWith(expect.stringMatching(/unknown/i)));
  });
});

describe("PlayerDetail - a deleted player", () => {
  it("carries a Deleted badge that says since when", () => {
    show({ ...ANNA, deleted_at: new Date(2026, 11, 2, 23, 59).toISOString() });
    expect(screen.getByText("Deleted")).toHaveAttribute("title", "Deleted on 02.12.2026");
  });

  it("and nobody else does", () => {
    show();
    expect(screen.queryByText("Deleted")).not.toBeInTheDocument();
  });
});
