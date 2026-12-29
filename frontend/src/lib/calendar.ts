/**
 * The calendar behind the date fields: which days a month shows, and where the
 * keyboard goes from one. Days are local midnights, built through the Date
 * constructor rather than by adding 24 hours, which a clock change would shift.
 *
 * Pure helpers only - no React.
 */

const WEEKS = 6;

export const startOfDay = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

export const addDays = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** Days since Monday, where every week starts here. */
const weekday = (date: Date): number => (date.getDay() + 6) % 7;

/** Same day of another month, or its last one if it's shorter. */
export function addMonths(date: Date, months: number): Date {
  const lastDay = new Date(date.getFullYear(), date.getMonth() + months + 1, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + months, Math.min(date.getDate(), lastDay));
}

/** The weeks a month is shown in, Monday first. Always six, so the height never changes. */
export function monthGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  return Array.from({ length: WEEKS * 7 }, (_, i) => addDays(first, i - weekday(first)));
}

export const sameDay = (a: Date, b: Date): boolean =>
  startOfDay(a).getTime() === startOfDay(b).getTime();

/** Where a key moves to from a day, or null for a key that doesn't. */
export function stepDay(from: Date, key: string, shift: boolean): Date | null {
  switch (key) {
    case "ArrowLeft":
      return addDays(from, -1);
    case "ArrowRight":
      return addDays(from, 1);
    case "ArrowUp":
      return addDays(from, -7);
    case "ArrowDown":
      return addDays(from, 7);
    case "Home":
      return addDays(from, -weekday(from));
    case "End":
      return addDays(from, 6 - weekday(from));
    case "PageUp":
      return addMonths(from, shift ? -12 : -1);
    case "PageDown":
      return addMonths(from, shift ? 12 : 1);
    default:
      return null;
  }
}
