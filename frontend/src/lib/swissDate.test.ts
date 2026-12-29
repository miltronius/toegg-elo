import { describe, expect, it } from "vitest";
import {
  normalizeSwissDate,
  parseSwissDateTime,
  toSwissDate,
  toSwissDateTime,
  typeSwissDate,
} from "./swissDate";

const NOW = Date.parse("2026-08-02T12:00:00Z");
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

/** What the field holds after typing the keys one by one at its end. */
const typed = (keys: string, start = "") =>
  [...keys].reduce((text, key) => typeSwissDate(text, text + key), start);

describe("typeSwissDate - typing on at the end", () => {
  it("adds the separators as the next digit arrives", () => {
    expect(typed("03")).toBe("03");
    expect(typed("038")).toBe("03.8");
    expect(typed("03082")).toBe("03.08.2");
    expect(typed("03082026")).toBe("03.08.2026");
    expect(typed("030820261830")).toBe("03.08.2026 18:30");
  });

  it("goes along with separators typed by hand, single digits included", () => {
    expect(typed("3.8.2026 18:30")).toBe("3.8.2026 18:30");
    expect(typed("03.08.2026, 18:30")).toBe("03.08.2026, 18:30");
  });

  it("splits up pasted digits", () => {
    expect(typeSwissDate("", "03082026 1800")).toBe("03.08.2026 18:00");
  });
});

describe("typeSwissDate - editing", () => {
  it("leaves the rest where it is when something in the middle is deleted", () => {
    expect(typeSwissDate("03.08.2026 18:30", "0.08.2026 18:30")).toBe("0.08.2026 18:30");
    expect(typeSwissDate("03.08.2026 18:30", "03..2026 18:30")).toBe("03..2026 18:30");
    expect(typeSwissDate("03.08.2026", "0308.2026")).toBe("0308.2026");
  });

  it("leaves the rest where it is when something is put back in", () => {
    expect(typeSwissDate("0.08.2026 18:30", "05.08.2026 18:30")).toBe("05.08.2026 18:30");
  });

  it("deletes backwards one character at a time, then types on", () => {
    let text = "03.08.2026";
    while (text.length > 3) text = typeSwissDate(text, text.slice(0, -1));
    expect(text).toBe("03.");
    expect(typed("112027", text)).toBe("03.11.2027");
  });
});

describe("normalizeSwissDate", () => {
  it("writes a readable date out in full", () => {
    expect(normalizeSwissDate("3.8.2026", false)).toBe("03.08.2026");
    expect(normalizeSwissDate("3.8.2026 9:05", true)).toBe("03.08.2026 09:05");
    expect(normalizeSwissDate("03082026", false)).toBe("03.08.2026");
  });

  it("shows the midnight a missing time stands for", () => {
    expect(normalizeSwissDate("03.08.2026", true)).toBe("03.08.2026 00:00");
  });

  it("or the time the field gives a bare date", () => {
    expect(normalizeSwissDate("3.8.2026", true, "23:59")).toBe("03.08.2026 23:59");
    expect(normalizeSwissDate("3.8.2026 00:00", true, "23:59")).toBe("03.08.2026 00:00");
  });

  it("leaves anything else as typed, to be corrected", () => {
    expect(normalizeSwissDate("31.02.2026", true)).toBe("31.02.2026");
    expect(normalizeSwissDate("03.08.", true)).toBe("03.08.");
    expect(normalizeSwissDate("", true)).toBe("");
  });
});

describe("toSwissDate", () => {
  it("is the day without the time", () => {
    expect(toSwissDate(new Date(2026, 7, 3, 18, 30))).toBe("03.08.2026");
  });
});

describe("Swiss date/time fields", () => {
  it("renders an instant in dd.mm.yyyy hh:mm", () => {
    expect(toSwissDateTime(iso(0))).toMatch(/^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/);
  });

  it("round-trips to the same minute", () => {
    const back = parseSwissDateTime(toSwissDateTime(new Date(NOW).toISOString()));
    expect(back.kind).toBe("ok");
    if (back.kind !== "ok") return;
    // The field carries minute precision, so compare at that granularity.
    expect(Math.floor(Date.parse(back.iso) / 60_000)).toBe(Math.floor(NOW / 60_000));
  });

  it("reads day-first, not month-first", () => {
    // The whole point: 03.08 is 3 August, never 8 March.
    const parsed = parseSwissDateTime("03.08.2026 09:30");
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") return;
    const d = new Date(parsed.iso);
    expect(d.getDate()).toBe(3);
    expect(d.getMonth()).toBe(7);
  });

  it("treats the typed time as local wall-clock", () => {
    const parsed = parseSwissDateTime("03.08.2026 18:00");
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") return;
    expect(new Date(parsed.iso).getHours()).toBe(18);
  });

  it("defaults a bare date to midnight", () => {
    const parsed = parseSwissDateTime("03.08.2026");
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") return;
    const d = new Date(parsed.iso);
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
  });

  it("accepts single-digit parts and the app's own comma formatting", () => {
    expect(parseSwissDateTime("3.8.2026 9:05").kind).toBe("ok");
    expect(parseSwissDateTime("03.08.2026, 09:05").kind).toBe("ok");
  });

  it("reports a blank field as no bound rather than an error", () => {
    expect(parseSwissDateTime("").kind).toBe("empty");
    expect(parseSwissDateTime("   ").kind).toBe("empty");
    expect(toSwissDateTime(null)).toBe("");
  });

  it("rejects a date that does not exist instead of rolling it over", () => {
    // JS would happily turn 31.02 into 3 March; that must not save silently.
    expect(parseSwissDateTime("31.02.2026 10:00").kind).toBe("invalid");
    expect(parseSwissDateTime("32.01.2026").kind).toBe("invalid");
    expect(parseSwissDateTime("01.13.2026").kind).toBe("invalid");
  });

  it("rejects an impossible time", () => {
    expect(parseSwissDateTime("01.02.2026 24:00").kind).toBe("invalid");
    expect(parseSwissDateTime("01.02.2026 10:60").kind).toBe("invalid");
  });

  it("rejects other formats outright rather than guessing", () => {
    expect(parseSwissDateTime("2026-08-03T10:00").kind).toBe("invalid");
    expect(parseSwissDateTime("08/03/2026").kind).toBe("invalid");
    expect(parseSwissDateTime("nonsense").kind).toBe("invalid");
    expect(toSwissDateTime("nonsense")).toBe("");
  });
});
