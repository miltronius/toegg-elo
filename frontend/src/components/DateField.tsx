import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { addMonths, monthGrid, sameDay, startOfDay, stepDay } from "../lib/calendar";
import {
  SWISS_DATETIME_FORMAT,
  SWISS_DATE_FORMAT,
  normalizeSwissDate,
  parseSwissDateTime,
  toSwissDate,
  toSwissDateTime,
  typeSwissDate,
} from "../lib/swissDate";

interface DateFieldProps {
  /** The text in the field. Read it with parseSwissDateTime. */
  value: string;
  onChange: (text: string) => void;
  id?: string;
  /** Accessible name, where no <label> points at `id`. */
  label?: string;
  withTime?: boolean;
  /** `hh:mm` for a day that comes without one: "23:59" where the date is an end. */
  defaultTime?: string;
  /** First and last day offered. Typing can still go past them; the parent checks. */
  min?: Date;
  max?: Date;
  /** Named days offered under the calendar. */
  shortcuts?: { label: string; date: Date }[];
  disabled?: boolean;
  /** Open the calendar right away, with the focus in it. */
  defaultOpen?: boolean;
  /** Sized for a table or header row instead of a form. */
  compact?: boolean;
}

const GAP = 4;
const EDGE = 8;

const two = (n: number) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, h) => two(h));
const MINUTES = Array.from({ length: 12 }, (_, i) => two(i * 5));

const parseDay = (text: string): Date | null => {
  const parsed = parseSwissDateTime(text);
  return parsed.kind === "ok" ? new Date(parsed.iso) : null;
};

/**
 * Every date in a form: a text field in Swiss format (see lib/swissDate.ts for
 * why not a native one) with a calendar. Typing and the calendar work on the same
 * text, which the parent holds and checks when saving.
 *
 * The calendar is portalled to <body> and placed by hand, because the fields sit
 * in places that clip: a table that scrolls sideways, a dialog that scrolls down.
 */
export function DateField({
  value,
  onChange,
  id,
  label,
  withTime = false,
  defaultTime = "00:00",
  min,
  max,
  shortcuts = [],
  disabled = false,
  defaultOpen = false,
  compact = false,
}: DateFieldProps) {
  const { t, i18n } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [today, setToday] = useState(() => new Date());
  // Set when the focus should follow to the calendar's current day.
  const focusDay = useRef(defaultOpen);

  const clamp = (day: Date): Date => {
    if (min && day < startOfDay(min)) return startOfDay(min);
    if (max && day > startOfDay(max)) return startOfDay(max);
    return day;
  };
  const startDay = () => clamp(startOfDay(parseDay(value) ?? new Date()));

  const [open, setOpen] = useState(defaultOpen);
  // The day the keyboard is on; its month is the one shown.
  const [current, setCurrent] = useState(startDay);
  // Holds a time chosen before there's a day to put it on.
  const [pendingTime, setPendingTime] = useState(defaultTime);

  const selected = parseDay(value);
  const time = selected ? toSwissDateTime(selected.toISOString()).slice(-5) : pendingTime;
  const showing = open && !disabled;

  const openCalendar = (withFocus: boolean) => {
    focusDay.current = withFocus;
    // A new Date even when already open, so the effect that moves the focus runs.
    setCurrent(open ? new Date(current) : startDay());
    setToday(new Date());
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    inputRef.current?.focus();
  };

  useLayoutEffect(() => {
    if (!showing) return;
    const place = () => {
      const pop = popRef.current;
      const field = rootRef.current?.getBoundingClientRect();
      if (!pop || !field) return;
      const { width, height } = pop.getBoundingClientRect();
      const above = field.top - GAP - height;
      const below = field.bottom + GAP;
      const top = below + height > window.innerHeight && above >= 0 ? above : below;
      const left = Math.max(EDGE, Math.min(field.left, window.innerWidth - width - EDGE));
      pop.style.top = `${top}px`;
      pop.style.left = `${left}px`;
    };
    place();
    // Captured, so a scroll inside a dialog or table counts too.
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [showing]);

  useEffect(() => {
    if (!showing) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !popRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [showing]);

  useEffect(() => {
    if (!showing || !focusDay.current) return;
    focusDay.current = false;
    popRef.current
      ?.querySelector<HTMLElement>(".date-day[tabindex='0']")
      ?.focus({ preventScroll: true });
  }, [showing, current]);

  const handleType = (after: string) => {
    let text = typeSwissDate(value, after);
    if (!withTime) text = text.replace(/(\d{4}).*$/, "$1");
    onChange(text);
    const day = parseDay(text);
    if (day) setCurrent(clamp(startOfDay(day)));
  };

  const writeOut = () => {
    const full = normalizeSwissDate(value, withTime, pendingTime);
    if (full !== value) onChange(full);
  };

  const pick = (day: Date) => {
    onChange(withTime ? `${toSwissDate(day)} ${time}` : toSwissDate(day));
    setCurrent(startOfDay(day));
    // With a time there may be more to choose.
    if (!withTime) close();
  };

  const pickTime = (next: string) => {
    setPendingTime(next);
    if (selected) onChange(`${toSwissDate(selected)} ${next}`);
  };

  // Escape closes the calendar only, not the dialog or form around the field.
  // Events from the portalled calendar bubble here as well.
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !showing) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  const handleGridKey = (e: KeyboardEvent) => {
    const next = stepDay(current, e.key, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    focusDay.current = true;
    setCurrent(clamp(next));
  };

  const inMonth = (day: Date) => day.getMonth() === current.getMonth();
  const outside = (day: Date) =>
    (min !== undefined && day < startOfDay(min)) || (max !== undefined && day > startOfDay(max));
  const days = showing ? monthGrid(current) : [];
  const monthDays = days.filter(inMonth);
  const format = (day: Date, options: Intl.DateTimeFormatOptions) =>
    day.toLocaleDateString(i18n.language, options);
  const [hour, minute] = time.split(":");
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort();

  return (
    <div
      ref={rootRef}
      className={`date-field${compact ? " date-field--compact" : ""}`}
      onKeyDown={handleKeyDown}
      onBlur={(e) => {
        const to = e.relatedTarget;
        if (to && !rootRef.current?.contains(to) && !popRef.current?.contains(to)) setOpen(false);
      }}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={label}
        placeholder={withTime ? SWISS_DATETIME_FORMAT : SWISS_DATE_FORMAT}
        value={value}
        disabled={disabled}
        onChange={(e) => handleType(e.target.value)}
        onBlur={writeOut}
        // On a phone the keyboard would cover it; the button opens it there.
        onPointerUp={(e) => e.pointerType !== "touch" && openCalendar(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            writeOut();
            setOpen(false);
          }
          if (e.key !== "ArrowDown") return;
          e.preventDefault();
          openCalendar(true);
        }}
      />
      <button
        type="button"
        className="date-field-toggle"
        aria-label={t("dateField.open")}
        aria-haspopup="dialog"
        aria-expanded={showing}
        disabled={disabled}
        onClick={() => (open ? close() : openCalendar(true))}
      >
        <span aria-hidden="true">📅</span>
      </button>
      {showing &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label={t("dateField.choose")}
            className="date-popover"
          >
            <div className="date-popover-head">
              <button
                type="button"
                className="date-nav"
                aria-label={t("dateField.prevMonth")}
                disabled={outside(new Date(monthDays[0].getTime() - 1))}
                onClick={() => setCurrent(clamp(addMonths(current, -1)))}
              >
                ‹
              </button>
              <span aria-live="polite">{format(current, { month: "long", year: "numeric" })}</span>
              <button
                type="button"
                className="date-nav"
                aria-label={t("dateField.nextMonth")}
                disabled={outside(addMonths(monthDays[0], 1))}
                onClick={() => setCurrent(clamp(addMonths(current, 1)))}
              >
                ›
              </button>
            </div>
            <div className="date-grid" onKeyDown={handleGridKey}>
              {days.slice(0, 7).map((day) => (
                <span key={day.getDay()} className="date-weekday" aria-hidden="true">
                  {format(day, { weekday: "short" })}
                </span>
              ))}
              {days.map((day) => {
                const isSelected = selected !== null && sameDay(day, selected);
                return (
                  <button
                    key={day.getTime()}
                    type="button"
                    className={`date-day${inMonth(day) ? "" : " is-other-month"}`}
                    aria-label={format(day, { day: "numeric", month: "long", year: "numeric" })}
                    aria-pressed={isSelected}
                    aria-current={sameDay(day, today) ? "date" : undefined}
                    tabIndex={sameDay(day, current) ? 0 : -1}
                    disabled={outside(day)}
                    onClick={() => pick(day)}
                  >
                    {day.getDate()}
                  </button>
                );
              })}
            </div>
            {withTime && (
              <div className="date-time">
                <select
                  aria-label={t("dateField.hour")}
                  value={hour}
                  onChange={(e) => pickTime(`${e.target.value}:${minute}`)}
                >
                  {HOURS.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
                <span aria-hidden="true">:</span>
                <select
                  aria-label={t("dateField.minute")}
                  value={minute}
                  onChange={(e) => pickTime(`${hour}:${e.target.value}`)}
                >
                  {minutes.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
                <button type="button" className="btn-small" onClick={close}>
                  {t("dateField.done")}
                </button>
              </div>
            )}
            {shortcuts.map(({ label: name, date }) => (
              <button
                key={name}
                type="button"
                className="btn-small date-shortcut"
                onClick={() => pick(date)}
              >
                {name} ({toSwissDate(date)})
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
