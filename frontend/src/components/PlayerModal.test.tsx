import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CreatePlayerModal } from "./PlayerModal";
import type { Player } from "../lib/supabase";

const { createPlayer, restorePlayer, me } = vi.hoisted(() => ({
  createPlayer: vi.fn(),
  restorePlayer: vi.fn(),
  me: { role: "user", myPlayerId: null },
}));
vi.mock("../lib/supabase", () => ({ createPlayer, restorePlayer }));
vi.mock("../contexts/AuthContext", () => ({ useMe: () => me }));

const player = (id: string, name: string, deleted_at: string | null = null): Player => ({
  id,
  name,
  current_elo: 1500,
  matches_played: 1,
  wins: 1,
  losses: 0,
  created_at: "2026-01-05T10:00:00Z",
  anonymous_name: null,
  is_linked: false,
  deleted_at,
});
const PLAYERS = [player("anna", "Anna"), player("zoe", "Zoe", "2026-12-10T12:00:00Z")];

beforeEach(() => {
  me.role = "user";
  createPlayer.mockReset().mockResolvedValue({});
  restorePlayer.mockReset().mockResolvedValue(undefined);
});

async function add(name: string) {
  const onPlayerCreated = vi.fn();
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<CreatePlayerModal isOpen players={PLAYERS} onPlayerCreated={onPlayerCreated} onClose={onClose} />);
  await user.type(screen.getByPlaceholderText("Player name"), name);
  await user.click(screen.getByRole("button", { name: "Create" }));
  return { onPlayerCreated, onClose, user };
}

describe("CreatePlayerModal", () => {
  it("adds a player under a free name, trimmed", async () => {
    const { onPlayerCreated } = await add(" Ben ");
    expect(createPlayer).toHaveBeenCalledWith("Ben", expect.any(String));
    await waitFor(() => expect(onPlayerCreated).toHaveBeenCalledOnce());
  });

  it("says when the name is taken", async () => {
    await add("Anna");
    expect(createPlayer).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("already a player called Anna");
  });

  it("says so as well when only the database knew", async () => {
    createPlayer.mockRejectedValue({ code: "23505", message: "duplicate key value" });
    await add("Ben");
    expect(await screen.findByRole("alert")).toHaveTextContent("already a player called Ben");
  });

  it("sends a user to an admin when a deleted player has the name", async () => {
    await add("Zoe");
    expect(createPlayer).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Zoe was deleted on 10\.12\.2026.*admin/);
    expect(screen.queryByRole("button", { name: /Restore/ })).not.toBeInTheDocument();
  });

  it("offers an admin to restore them instead", async () => {
    me.role = "admin";
    const { onPlayerCreated, onClose, user } = await add("Zoe");
    await user.click(screen.getByRole("button", { name: /Restore Zoe/ }));
    expect(restorePlayer).toHaveBeenCalledWith("zoe");
    await waitFor(() => expect(onPlayerCreated).toHaveBeenCalledOnce());
    expect(onClose).toHaveBeenCalledOnce();
  });
});
