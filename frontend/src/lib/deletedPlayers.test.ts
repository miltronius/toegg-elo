import { describe, expect, it } from "vitest";
import {
  activePlayers,
  dayAfterLastGame,
  isDeleted,
  isGoneBy,
  parseDeletionDate,
  statsOfActivePlayers,
} from "./deletedPlayers";
import { toSwissDate } from "./swissDate";

const anna = { id: "p1", deleted_at: null };
const ben = { id: "p2", deleted_at: "2026-12-10T12:00:00+00:00" };

describe("deleted players", () => {
  it("are told apart by their deletion date", () => {
    expect(isDeleted(anna)).toBe(false);
    expect(isDeleted(ben)).toBe(true);
    expect(activePlayers([anna, ben])).toEqual([anna]);
  });

  it("are gone from their deletion date on, not before", () => {
    expect(isGoneBy(ben, "2026-12-10T11:59:59Z")).toBe(false);
    expect(isGoneBy(ben, "2026-12-10T12:00:00Z")).toBe(true);
    expect(isGoneBy(ben, "2026-12-11T00:00:00Z")).toBe(true);
    expect(isGoneBy(anna, "2099-01-01T00:00:00Z")).toBe(false);
  });

  it("drop out of the standings nominations are read from", () => {
    const stats = [{ player_id: "p1" }, { player_id: "p2" }];
    expect(statsOfActivePlayers(stats, [anna, ben])).toEqual([{ player_id: "p1" }]);
  });
});

describe("dayAfterLastGame", () => {
  const now = new Date(2026, 11, 15, 16, 30).getTime();
  const after = (...lastGame: [number, number, number, number]) =>
    toSwissDate(dayAfterLastGame(new Date(...lastGame).toISOString(), now));

  it("is the next day, across months too", () => {
    expect(after(2026, 10, 20, 17)).toBe("21.11.2026");
    expect(after(2026, 10, 30, 17)).toBe("01.12.2026");
  });

  it("is never in the future", () => {
    expect(after(2026, 11, 14, 17)).toBe("15.12.2026");
    expect(after(2026, 11, 15, 12)).toBe("15.12.2026");
  });
});

describe("parseDeletionDate", () => {
  // Local time throughout: the admin types a day where they are.
  const now = new Date(2026, 11, 15, 16, 30).getTime();

  it("takes the whole day, so that day's matches are still drawn", () => {
    const parsed = parseDeletionDate("20.11.2026", now);
    const endOfDay = new Date(2026, 10, 20, 23, 59, 59, 999).toISOString();
    expect(parsed).toEqual({ kind: "ok", iso: endOfDay });
    const leaver = { deleted_at: endOfDay };
    expect(isGoneBy(leaver, new Date(2026, 10, 20, 17, 0).toISOString())).toBe(false);
    expect(isGoneBy(leaver, new Date(2026, 10, 21, 8, 0).toISOString())).toBe(true);
  });

  it("stops at the present for today, and refuses later days", () => {
    expect(parseDeletionDate("15.12.2026", now)).toEqual({
      kind: "ok",
      iso: new Date(now).toISOString(),
    });
    expect(parseDeletionDate("16.12.2026", now)).toEqual({ kind: "future" });
  });

  it("can't lie before the player's last game, but may be the same day", () => {
    const lastGame = new Date(2026, 10, 20, 17, 0).toISOString();
    expect(parseDeletionDate("19.11.2026", now, lastGame)).toEqual({ kind: "before_last_game" });
    expect(parseDeletionDate("20.11.2026", now, lastGame).kind).toBe("ok");
    expect(parseDeletionDate("21.11.2026", now, lastGame).kind).toBe("ok");
  });

  it("reports a typo or an empty field", () => {
    expect(parseDeletionDate("31.02.2026", now)).toEqual({ kind: "invalid" });
    expect(parseDeletionDate("20.11.", now)).toEqual({ kind: "invalid" });
    expect(parseDeletionDate("", now)).toEqual({ kind: "invalid" });
  });
});
