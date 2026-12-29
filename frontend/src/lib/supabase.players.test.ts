import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deletePlayer,
  restorePlayer,
  setPlayerDeletionDate,
  updatePlayerAnonymousName,
  updatePlayerName,
} from "./supabase";

// Only the client is faked: what matters is the request that leaves the app,
// since RLS refuses a direct UPDATE on players to everyone but admins.
const client = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => client }));

beforeEach(() => {
  client.rpc.mockReset().mockResolvedValue({ error: null });
  client.from.mockReset();
});

describe("renaming a player", () => {
  it("changes the name through rename_player and leaves the anonymous one out", async () => {
    await updatePlayerName("p1", "Anna");
    expect(client.rpc).toHaveBeenCalledOnce();
    expect(client.rpc).toHaveBeenCalledWith("rename_player", {
      p_player_id: "p1",
      p_name: "Anna",
    });
    expect(client.from).not.toHaveBeenCalled();
  });

  it("changes the anonymous name the same way", async () => {
    await updatePlayerAnonymousName("p1", "Mozart");
    expect(client.rpc).toHaveBeenCalledOnce();
    expect(client.rpc).toHaveBeenCalledWith("rename_player", {
      p_player_id: "p1",
      p_anonymous_name: "Mozart",
    });
    expect(client.from).not.toHaveBeenCalled();
  });

  it("passes a refusal on to the caller", async () => {
    const refusal = { message: "player_already_linked" };
    client.rpc.mockResolvedValue({ error: refusal });
    await expect(updatePlayerName("p1", "Anna")).rejects.toBe(refusal);
    await expect(updatePlayerAnonymousName("p1", "Mozart")).rejects.toBe(refusal);
  });
});

describe("deleting and restoring a player", () => {
  it("makes one request and leaves every match to the database", async () => {
    await deletePlayer("p1", false);
    expect(client.rpc).toHaveBeenCalledOnce();
    expect(client.rpc).toHaveBeenCalledWith("delete_player", {
      p_player_id: "p1",
      p_permanently: false,
    });
    expect(client.from).not.toHaveBeenCalled();
  });

  it("restores through restore_player", async () => {
    await restorePlayer("p1");
    expect(client.rpc).toHaveBeenCalledOnce();
    expect(client.rpc).toHaveBeenCalledWith("restore_player", { p_player_id: "p1" });
  });

  it("moves the date through set_player_deletion_date", async () => {
    await setPlayerDeletionDate("p1", "2026-11-20T22:59:00.000Z");
    expect(client.rpc).toHaveBeenCalledOnce();
    expect(client.rpc).toHaveBeenCalledWith("set_player_deletion_date", {
      p_player_id: "p1",
      p_deleted_at: "2026-11-20T22:59:00.000Z",
    });
    expect(client.from).not.toHaveBeenCalled();
  });

  it("passes a refusal on to the caller", async () => {
    const refusal = { message: "player_has_matches" };
    client.rpc.mockResolvedValue({ error: refusal });
    await expect(deletePlayer("p1", true)).rejects.toBe(refusal);
    await expect(restorePlayer("p1")).rejects.toBe(refusal);
    await expect(setPlayerDeletionDate("p1", "x")).rejects.toBe(refusal);
  });
});
