import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlayerAdmin } from "./PlayerAdmin";
import type { Match, Player } from "../lib/supabase";

const { deletePlayer, restorePlayer, setPlayerDeletionDate, refreshMyPlayer } = vi.hoisted(() => ({
  setPlayerDeletionDate: vi.fn(),
  deletePlayer: vi.fn(),
  restorePlayer: vi.fn(),
  refreshMyPlayer: vi.fn(),
}));
vi.mock("../lib/supabase", () => ({ deletePlayer, restorePlayer, setPlayerDeletionDate }));
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ myPlayerId: "new", refreshMyPlayer }),
}));

const player = (id: string, name: string, deleted_at: string | null = null): Player => ({
  id,
  name,
  current_elo: 1500,
  matches_played: 0,
  wins: 0,
  losses: 0,
  created_at: "2026-01-05T10:00:00Z",
  anonymous_name: null,
  is_linked: false,
  deleted_at,
});
const PLAYERS = [
  player("new", "Nina"),
  player("zoe", "Zoe", "2026-12-10T12:00:00Z"),
  player("ben", "Ben"),
  player("anna", "Anna"),
];
const MATCH = {
  id: "m1",
  team_a_player_1_id: "anna",
  team_a_player_2_id: "ben",
  team_b_player_1_id: "zoe",
  team_b_player_2_id: "other",
  created_at: new Date(2026, 10, 3, 12, 30).toISOString(),
} as Match;

const confirm = vi.fn();
beforeEach(() => {
  vi.stubGlobal("confirm", confirm);
  confirm.mockReset().mockReturnValue(true);
  deletePlayer.mockReset().mockResolvedValue(undefined);
  restorePlayer.mockReset().mockResolvedValue(undefined);
  setPlayerDeletionDate.mockReset().mockResolvedValue(undefined);
  refreshMyPlayer.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const onChanged = vi.fn();
  render(<PlayerAdmin players={PLAYERS} matches={[MATCH]} onChanged={onChanged} />);
  return { onChanged, user: userEvent.setup() };
}
const names = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.querySelector(".player-admin-name")?.textContent);
const rowOf = (name: string) => screen.getByText(name).closest("tr")!;
const press = (user: ReturnType<typeof userEvent.setup>, name: string, action: string) =>
  user.click(within(rowOf(name)).getByRole("button", { name: new RegExp(action) }));

describe("PlayerAdmin", () => {
  it("lists everyone by name, deleted players last with their date", () => {
    setup();
    expect(names()).toEqual(["Anna", "Ben", "Nina", "Zoe"]);
    expect(rowOf("Anna")).toHaveTextContent("1");
    expect(rowOf("Zoe")).toHaveTextContent("10.12.2026");
  });

  it("shows when everyone played last", () => {
    setup();
    expect(rowOf("Anna")).toHaveTextContent("03.11.2026");
    expect(rowOf("Nina")).not.toHaveTextContent("03.11.2026");
  });

  it("flags a player who has matches, and says they can be restored", async () => {
    const { onChanged, user } = setup();
    await press(user, "Anna", "Delete");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Anna.*restore/s));
    expect(deletePlayer).toHaveBeenCalledWith("anna", false);
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(refreshMyPlayer).not.toHaveBeenCalled();
  });

  it("removes a player without matches for good, and says so", async () => {
    const { onChanged, user } = setup();
    await press(user, "Nina", "Delete");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Nina.*can't be undone/s));
    expect(deletePlayer).toHaveBeenCalledWith("new", true);
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    // Nina was this admin's own player, so their link is gone too.
    expect(refreshMyPlayer).toHaveBeenCalledOnce();
  });

  it("does nothing when the admin backs out", async () => {
    confirm.mockReturnValue(false);
    const { onChanged, user } = setup();
    await press(user, "Anna", "Delete");
    expect(deletePlayer).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("restores without asking", async () => {
    const { onChanged, user } = setup();
    await press(user, "Zoe", "Restore");
    expect(confirm).not.toHaveBeenCalled();
    expect(restorePlayer).toHaveBeenCalledWith("zoe");
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  });

  it("explains a refusal, and refetches so the list is right for the next try", async () => {
    deletePlayer.mockRejectedValue({ message: "player_has_matches" });
    const { onChanged, user } = setup();
    await press(user, "Nina", "Delete");
    expect(await screen.findByRole("alert")).toHaveTextContent(/has played a match/);
    expect(onChanged).toHaveBeenCalledOnce();
  });
});

describe("PlayerAdmin - sorting and filtering", () => {
  // Added in the order Cleo, Anna, Ben; Ben played twice, Anna once, Cleo never.
  // Dora, deleted, has the most matches and was added last.
  const added = (p: Player, created_at: string) => ({ ...p, created_at });
  const FIELD = [
    added(player("ben", "Ben"), "2026-03-01T10:00:00Z"),
    added(player("dora", "Dora", "2026-12-10T12:00:00Z"), "2026-04-01T10:00:00Z"),
    added(player("anna", "Anna"), "2026-02-01T10:00:00Z"),
    added(player("cleo", "Cléo"), "2026-01-01T10:00:00Z"),
  ];
  const game = (id: string, a: string, b: string, created_at: string) =>
    ({
      id,
      team_a_player_1_id: a,
      team_a_player_2_id: b,
      team_b_player_1_id: "x",
      team_b_player_2_id: "y",
      created_at,
    }) as Match;
  // Newest first, as the app has them. Anna played last.
  const GAMES = [
    game("m3", "anna", "dora", "2026-06-03T10:00:00Z"),
    game("m2", "ben", "dora", "2026-06-02T10:00:00Z"),
    game("m1", "ben", "dora", "2026-06-01T10:00:00Z"),
  ];
  const show = () => {
    render(<PlayerAdmin players={FIELD} matches={GAMES} onChanged={vi.fn()} />);
    return userEvent.setup();
  };
  const header = (name: string) => screen.getByRole("columnheader", { name });
  const sortBy = (user: ReturnType<typeof userEvent.setup>, name: string) =>
    user.click(within(header(name)).getByRole("button"));

  it("sorts by name both ways, deleted players staying last", async () => {
    const user = show();
    expect(names()).toEqual(["Anna", "Ben", "Cléo", "Dora"]);
    expect(header("Player")).toHaveAttribute("aria-sort", "ascending");
    await sortBy(user, "Player");
    expect(names()).toEqual(["Cléo", "Ben", "Anna", "Dora"]);
    expect(header("Player")).toHaveAttribute("aria-sort", "descending");
  });

  it("sorts by matches, most first", async () => {
    const user = show();
    await sortBy(user, "Matches");
    expect(names()).toEqual(["Ben", "Anna", "Cléo", "Dora"]);
    expect(header("Player")).not.toHaveAttribute("aria-sort");
    await sortBy(user, "Matches");
    expect(names()).toEqual(["Cléo", "Anna", "Ben", "Dora"]);
  });

  it("sorts by the last game, latest first, who never played at the end", async () => {
    const user = show();
    await sortBy(user, "Last game");
    expect(names()).toEqual(["Anna", "Ben", "Cléo", "Dora"]);
    await sortBy(user, "Last game");
    expect(names()).toEqual(["Cléo", "Ben", "Anna", "Dora"]);
  });

  it("sorts by the date added, newest first", async () => {
    const user = show();
    await sortBy(user, "Added");
    expect(names()).toEqual(["Ben", "Anna", "Cléo", "Dora"]);
    await sortBy(user, "Added");
    expect(names()).toEqual(["Cléo", "Anna", "Ben", "Dora"]);
  });

  it("sorts by the deletion date, latest first, active players after them", async () => {
    render(
      <PlayerAdmin
        players={[...FIELD, player("ed", "Ed", "2026-12-12T12:00:00Z")]}
        matches={GAMES}
        onChanged={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await sortBy(user, "Deleted on");
    expect(names()).toEqual(["Ed", "Dora", "Anna", "Ben", "Cléo"]);
    await sortBy(user, "Deleted on");
    expect(names()).toEqual(["Dora", "Ed", "Anna", "Ben", "Cléo"]);
  });

  it("finds a player by name, accents or not", async () => {
    const user = show();
    await user.type(screen.getByRole("searchbox"), "cleo");
    expect(names()).toEqual(["Cléo"]);
  });

  it("narrows to active or deleted players", async () => {
    const user = show();
    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(names()).toEqual(["Anna", "Ben", "Cléo"]);
    await user.click(screen.getByRole("button", { name: "Deleted" }));
    expect(names()).toEqual(["Dora"]);
    expect(screen.getByRole("button", { name: "Deleted" })).toHaveAttribute("aria-pressed", "true");
  });

  it("says so when nobody is left", async () => {
    const user = show();
    await user.type(screen.getByRole("searchbox"), "nobody");
    expect(screen.getByText("No players match.")).toBeInTheDocument();
  });
});

describe("PlayerAdmin - changing the deletion date", () => {
  const edit = async (user: ReturnType<typeof userEvent.setup>, date: string) => {
    await user.click(screen.getByRole("button", { name: "Change the deletion date of Zoe" }));
    const field = screen.getByRole("textbox", { name: "Deletion date of Zoe" });
    expect(field).toHaveValue("10.12.2026");
    await user.clear(field);
    if (date) await user.type(field, date);
    return field;
  };

  it("is only offered for deleted players", () => {
    setup();
    expect(screen.getAllByRole("button", { name: /Change the deletion date/ })).toHaveLength(1);
  });

  it("saves the typed day, through to its end", async () => {
    const { onChanged, user } = setup();
    await edit(user, "20112026{Enter}");
    expect(setPlayerDeletionDate).toHaveBeenCalledWith(
      "zoe",
      new Date(2026, 10, 20, 23, 59, 59, 999).toISOString(),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(screen.queryByRole("textbox", { name: /Deletion date/ })).not.toBeInTheDocument();
  });

  it("keeps the field open on a typo, and says what's wrong", async () => {
    const { user } = setup();
    const field = await edit(user, "31022026{Enter}");
    expect(setPlayerDeletionDate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("dd.mm.yyyy");
    expect(field).toBeInTheDocument();
  });

  it("refuses a day before their last game, and says when that was", async () => {
    const { user } = setup();
    await edit(user, "02112026{Enter}");
    expect(setPlayerDeletionDate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("03.11.2026");
  });

  it("opens a calendar that only offers the days from their last game to today", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Change the deletion date of Zoe" }));
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByRole("button", { name: "November 2, 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Previous month" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "November 3, 2026" }));
    await user.click(screen.getByRole("button", { name: "Save date" }));
    expect(setPlayerDeletionDate).toHaveBeenCalledWith(
      "zoe",
      new Date(2026, 10, 3, 23, 59, 59, 999).toISOString(),
    );
  });

  it("has a button for the day after their last game", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Change the deletion date of Zoe" }));
    await user.click(screen.getByRole("button", { name: "Day after last game (04.11.2026)" }));
    expect(screen.getByRole("textbox", { name: "Deletion date of Zoe" })).toHaveValue("04.11.2026");
    await user.click(screen.getByRole("button", { name: "Save date" }));
    expect(setPlayerDeletionDate).toHaveBeenCalledWith(
      "zoe",
      new Date(2026, 10, 4, 23, 59, 59, 999).toISOString(),
    );
  });

  it("refuses a day that hasn't come yet", async () => {
    const { user } = setup();
    await edit(user, "01012199{Enter}");
    expect(setPlayerDeletionDate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/future/);
  });

  it("changes nothing on Escape", async () => {
    const { onChanged, user } = setup();
    // The first one closes the calendar.
    await edit(user, "20112026{Escape}{Escape}");
    expect(setPlayerDeletionDate).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(rowOf("Zoe")).toHaveTextContent("10.12.2026");
  });
});
