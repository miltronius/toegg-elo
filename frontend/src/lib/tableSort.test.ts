import { describe, expect, it } from "vitest";
import { matchesSearch, nextSort, type TableSort } from "./tableSort";

describe("nextSort", () => {
  const byName: TableSort<"name" | "matches"> = { key: "name", dir: "asc" };

  it("starts a new column in its own first direction", () => {
    expect(nextSort(byName, "matches", "desc")).toEqual({ key: "matches", dir: "desc" });
  });

  it("flips the column that is already sorted", () => {
    expect(nextSort(byName, "name", "asc")).toEqual({ key: "name", dir: "desc" });
    expect(nextSort({ key: "name", dir: "desc" }, "name", "asc")).toEqual(byName);
  });
});

describe("matchesSearch", () => {
  it("finds any of the texts, ignoring case and accents", () => {
    expect(matchesSearch("muller", ["a@b.ch", "Jürg Müller"])).toBe(true);
    expect(matchesSearch("B.CH", ["a@b.ch", null])).toBe(true);
    expect(matchesSearch("zoe", ["a@b.ch", null])).toBe(false);
  });

  it("matches everything while nothing is typed", () => {
    expect(matchesSearch("  ", [null])).toBe(true);
  });
});
