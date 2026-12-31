import { describe, expect, it } from "vitest";
import { monthGrid, sameDay, stepDay } from "./calendar";
import { toSwissDate } from "./swissDate";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);

describe("monthGrid", () => {
  it("shows six weeks from Monday, always the same height", () => {
    // December 2026 starts on a Tuesday.
    const days = monthGrid(day(2026, 12, 15));
    expect(days).toHaveLength(42);
    expect(toSwissDate(days[0])).toBe("30.11.2026");
    expect(toSwissDate(days[1])).toBe("01.12.2026");
    expect(toSwissDate(days[41])).toBe("10.01.2027");
  });

  it("starts with the 1st when that's a Monday, and handles a Sunday", () => {
    expect(toSwissDate(monthGrid(day(2026, 6, 10))[0])).toBe("01.06.2026");
    expect(toSwissDate(monthGrid(day(2026, 11, 10))[0])).toBe("26.10.2026");
  });

  it("has every day once across a clock change", () => {
    const days = monthGrid(day(2026, 10, 1)).map(toSwissDate);
    expect(new Set(days).size).toBe(42);
  });
});

describe("sameDay", () => {
  it("ignores the time", () => {
    expect(sameDay(new Date(2026, 11, 15, 0, 0), new Date(2026, 11, 15, 23, 59))).toBe(true);
    expect(sameDay(day(2026, 12, 15), day(2026, 11, 15))).toBe(false);
  });
});

describe("stepDay", () => {
  const step = (from: Date, key: string, shift = false) => {
    const to = stepDay(from, key, shift);
    return to && toSwissDate(to);
  };
  const from = day(2026, 12, 15); // a Tuesday

  it("moves by day, week, and to the ends of the week", () => {
    expect(step(from, "ArrowLeft")).toBe("14.12.2026");
    expect(step(from, "ArrowRight")).toBe("16.12.2026");
    expect(step(from, "ArrowUp")).toBe("08.12.2026");
    expect(step(from, "ArrowDown")).toBe("22.12.2026");
    expect(step(from, "Home")).toBe("14.12.2026");
    expect(step(from, "End")).toBe("20.12.2026");
  });

  it("moves by month, or by year with shift, keeping to the month's last day", () => {
    expect(step(from, "PageUp")).toBe("15.11.2026");
    expect(step(from, "PageDown")).toBe("15.01.2027");
    expect(step(from, "PageDown", true)).toBe("15.12.2027");
    expect(step(day(2027, 1, 31), "PageDown")).toBe("28.02.2027");
  });

  it("leaves other keys alone", () => {
    expect(step(from, "a")).toBeNull();
  });
});
