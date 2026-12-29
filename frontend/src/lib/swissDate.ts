/**
 * Dates as text: `dd.mm.yyyy`, or `dd.mm.yyyy hh:mm` with a time. What every date
 * field (DateField) holds, reads and writes.
 *
 * Text rather than `<input type="date">`: a native picker renders in the
 * *browser's* locale, which no attribute can override, so a de-CH user on an
 * en-US browser would get mm/dd/yyyy here while every other date in the app
 * (DATE_LOCALE) is Swiss.
 *
 * Both directions are wall-clock local time: an admin scheduling "18:00" means
 * 18:00 where they are. Pure helpers only - no React.
 */

/** The formats the fields read and write, shown as a hint. */
export const SWISS_DATE_FORMAT = "dd.mm.yyyy";
export const SWISS_DATETIME_FORMAT = "dd.mm.yyyy hh:mm";

// Time is optional (midnight if omitted); separators are lenient about spaces
// and a comma, since "2.8.2026, 18:00" is what a copy-paste from the app's own
// date formatting looks like.
const SWISS_DATETIME_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[\s,]+(\d{1,2}):(\d{2}))?$/;

const pad = (n: number) => String(n).padStart(2, "0");

/** A day → `dd.mm.yyyy`. */
export const toSwissDate = (date: Date): string =>
  `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;

/** ISO instant → `dd.mm.yyyy hh:mm` in local time. Empty for no date. */
export function toSwissDateTime(iso: string | null): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return `${toSwissDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Where a digit typed straight on starts the next part, and what goes before it. */
const NEXT_PART: [RegExp, string][] = [
  [/^(\d{2})(\d)/, "$1.$2"],
  [/^(\d{1,2}\.\d{2})(\d)/, "$1.$2"],
  [/^(\d{1,2}\.\d{1,2}\.\d{4})(\d)/, "$1 $2"],
  [/^(\d{1,2}\.\d{1,2}\.\d{4}[\s,]+\d{2})(\d)/, "$1:$2"],
];

const separate = (text: string): string =>
  NEXT_PART.reduce((out, [pattern, parts]) => out.replace(pattern, parts), text);

/**
 * What the field shows after an edit. Typing on at the end fills in the dots,
 * the space and the colon, so digits alone are enough. **Any other edit is left
 * exactly as it is**: an earlier version re-flowed all digits on every
 * keystroke, so deleting one in the middle pulled everything after it along.
 */
export const typeSwissDate = (before: string, after: string): string =>
  after.length > before.length && after.startsWith(before) ? separate(after) : after;

/**
 * Three outcomes, not two: a blank field means "no date", but a typo has to be
 * reported rather than silently dropped - quietly treating `31.02.2026` as "no
 * end date" would publish a banner that never stops.
 */
export type ParsedMoment =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "ok"; iso: string };

export function parseSwissDateTime(value: string): ParsedMoment {
  const text = value.trim();
  if (!text) return { kind: "empty" };

  const m = SWISS_DATETIME_RE.exec(text);
  if (!m) return { kind: "invalid" };

  const [, dd, mm, yyyy, hh = "0", min = "0"] = m;
  const day = Number(dd);
  const month = Number(mm);
  const hours = Number(hh);
  const minutes = Number(min);
  if (month < 1 || month > 12 || day < 1 || hours > 23 || minutes > 59) {
    return { kind: "invalid" };
  }

  const d = new Date(Number(yyyy), month - 1, day, hours, minutes);
  // Rejects real-looking but non-existent dates: JS rolls 31.02 over into March,
  // so a field that survives the round-trip is the date the admin actually typed.
  if (d.getMonth() !== month - 1 || d.getDate() !== day) {
    return { kind: "invalid" };
  }

  return { kind: "ok", iso: d.toISOString() };
}

/**
 * The same date written out in full, for when the field is left: "3.8.2026" →
 * "03.08.2026 00:00". `time` is what a bare date gets. Anything unreadable stays
 * as typed, to be corrected.
 */
export function normalizeSwissDate(text: string, withTime: boolean, time = "00:00"): string {
  const full = separate(text.trim());
  const parsed = parseSwissDateTime(full);
  if (parsed.kind !== "ok") return text;
  const day = toSwissDate(new Date(parsed.iso));
  if (!withTime) return day;
  return full.includes(":") ? toSwissDateTime(parsed.iso) : `${day} ${time}`;
}
