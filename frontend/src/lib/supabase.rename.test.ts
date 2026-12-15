import { beforeEach, describe, expect, it, vi } from "vitest";
import { updatePlayerAnonymousName, updatePlayerName } from "./supabase";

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
