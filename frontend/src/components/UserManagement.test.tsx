import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UserManagement } from "./UserManagement";
import type { Player, PlayerAccount, Profile, Role } from "../lib/supabase";

const api = vi.hoisted(() => ({
  adminLinkPlayer: vi.fn(),
  getAllPlayerAccounts: vi.fn(),
  getAllProfiles: vi.fn(),
  recomputeAllAchievementsAdmin: vi.fn(),
  unlinkPlayer: vi.fn(),
  updateUserRole: vi.fn(),
}));
vi.mock("../lib/supabase", () => api);
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u2" }, refreshMyPlayer: vi.fn() }),
}));

const profile = (id: string, email: string, role: Role, created_at: string): Profile => ({
  id,
  email,
  role,
  created_at,
});
// Joined in the order mia, carl, adam, eva.
const PROFILES = [
  profile("u1", "mia@example.com", "viewer", "2026-01-01T10:00:00Z"),
  profile("u2", "carl@example.com", "admin", "2026-02-01T10:00:00Z"),
  profile("u3", "adam@example.com", "user", "2026-03-01T10:00:00Z"),
  profile("u4", "eva@example.com", "user", "2026-04-01T10:00:00Z"),
];
const player = (id: string, name: string): Player => ({
  id,
  name,
  current_elo: 1500,
  matches_played: 0,
  wins: 0,
  losses: 0,
  created_at: "2026-01-01T10:00:00Z",
  anonymous_name: null,
  is_linked: true,
  deleted_at: null,
});
const PLAYERS = [player("p1", "Zoé"), player("p2", "Bruno")];
const link = (user_id: string, player_id: string): PlayerAccount => ({
  user_id,
  player_id,
  linked_at: "2026-05-01T10:00:00Z",
});

beforeEach(() => {
  vi.clearAllMocks();
  api.getAllProfiles.mockResolvedValue(PROFILES);
  // Carl is Zoé, Eva is Bruno; Mia and Adam have no player.
  api.getAllPlayerAccounts.mockResolvedValue([link("u2", "p1"), link("u4", "p2")]);
});

async function show() {
  render(<UserManagement players={PLAYERS} />);
  await screen.findByText("mia@example.com");
  return userEvent.setup();
}
/** Who is listed, top to bottom, by the part before the @. */
const people = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => /(\w+)@/.exec(r.textContent ?? "")?.[1]);
const header = (name: string) => screen.getByRole("columnheader", { name });
const sortBy = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(within(header(name)).getByRole("button"));

describe("UserManagement - sorting", () => {
  it("starts in the order people joined, and flips it", async () => {
    const user = await show();
    expect(people()).toEqual(["mia", "carl", "adam", "eva"]);
    expect(header("Joined")).toHaveAttribute("aria-sort", "ascending");
    await sortBy(user, "Joined");
    expect(people()).toEqual(["eva", "adam", "carl", "mia"]);
  });

  it("sorts by email", async () => {
    const user = await show();
    await sortBy(user, "Email");
    expect(people()).toEqual(["adam", "carl", "eva", "mia"]);
  });

  it("sorts by role, admins first, equal roles by email", async () => {
    const user = await show();
    await sortBy(user, "Role");
    expect(people()).toEqual(["carl", "adam", "eva", "mia"]);
    await sortBy(user, "Role");
    expect(people()).toEqual(["mia", "adam", "eva", "carl"]);
  });

  it("sorts by player, accounts without one last either way", async () => {
    const user = await show();
    await sortBy(user, "Player");
    expect(people()).toEqual(["eva", "carl", "adam", "mia"]);
    await sortBy(user, "Player");
    expect(people()).toEqual(["carl", "eva", "adam", "mia"]);
  });
});

describe("UserManagement - filtering", () => {
  it("finds an account by email or by its player", async () => {
    const user = await show();
    const search = screen.getByRole("searchbox");
    await user.type(search, "ada");
    expect(people()).toEqual(["adam"]);
    await user.clear(search);
    await user.type(search, "zoe");
    expect(people()).toEqual(["carl"]);
  });

  it("narrows to one role", async () => {
    const user = await show();
    const roles = screen.getByRole("group", { name: "Role" });
    await user.click(within(roles).getByRole("button", { name: /user/i }));
    expect(people()).toEqual(["adam", "eva"]);
    await user.click(within(roles).getByRole("button", { name: "All" }));
    expect(people()).toHaveLength(4);
  });

  it("says so when nobody is left", async () => {
    const user = await show();
    await user.type(screen.getByRole("searchbox"), "nobody");
    expect(screen.getByText("No users match.")).toBeInTheDocument();
  });
});
