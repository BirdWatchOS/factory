// Clock times, day labels and ages, always in the person's time zone (date-fns + @date-fns/tz).
// Signed-in pages render only in the browser, so they use the browser's current zone.
import { TZDate } from "@date-fns/tz";
import {
  differenceInCalendarDays,
  format,
  formatDistanceStrict,
  isSameDay,
  isSameYear,
  subDays,
} from "date-fns";
import { createContext, createElement, type ReactNode, use, useSyncExternalStore } from "react";

/** The zone used when no valid time zone is available. */
export const FALLBACK_TIME_ZONE = "UTC";

/** The zone name when the runtime knows it, else null. */
export function validTimeZone(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
    return value;
  } catch {
    return null;
  }
}

/** The browser's own zone, e.g. "Asia/Ho_Chi_Minh". */
export function browserTimeZone(): string {
  try {
    return validTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? FALLBACK_TIME_ZONE;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
}

const TimeZoneContext = createContext<string>(FALLBACK_TIME_ZONE);

const subscribeNever = () => () => {};

/** Gives every time on the page one zone: the browser's, or UTC outside a browser. */
export function TimeZoneProvider({ children }: { children: ReactNode }) {
  const zone = useSyncExternalStore(subscribeNever, browserTimeZone, () => FALLBACK_TIME_ZONE);
  return createElement(TimeZoneContext, { value: zone }, children);
}

/** The zone every time on the page is shown in. */
export function useTimeZone(): string {
  return use(TimeZoneContext);
}

function zoned(at: number, timeZone: string): TZDate {
  return new TZDate(at, timeZone);
}

/** "2:41 PM". */
export function formatClock(at: number, timeZone: string): string {
  return format(zoned(at, timeZone), "p");
}

/** "Today", "Yesterday", "Monday, December 1", or "Monday, December 1, 2025" in another year. */
export function formatDay(at: number, timeZone: string, now: number = Date.now()): string {
  const day = zoned(at, timeZone);
  const today = zoned(now, timeZone);
  if (isSameDay(day, today)) return "Today";
  if (isSameDay(day, subDays(today, 1))) return "Yesterday";
  return format(day, isSameYear(day, today) ? "EEEE, MMMM d" : "EEEE, MMMM d, yyyy");
}

/** "Monday, December 1, 2026 at 2:41 PM", for tooltips and screen readers. */
export function formatFull(at: number, timeZone: string): string {
  return format(zoned(at, timeZone), "EEEE, MMMM d, yyyy 'at' p");
}

/**
 * A short age: "now", "3m", "2h", "5d", then a date ("Dec 1", or "Dec 1, 2025" in another
 * year). Pass the page's useTimeZone() value to format dates in the same zone.
 */
export function formatAgo(at: number, now: number, timeZone: string = FALLBACK_TIME_ZONE): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 45) return "now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const day = zoned(at, timeZone);
  const today = zoned(now, timeZone);
  const days = differenceInCalendarDays(today, day);
  if (days < 7) return `${Math.max(1, days)}d`;
  return format(day, isSameYear(day, today) ? "MMM d" : "MMM d, yyyy");
}

/** The spoken form of an age: "3 minutes ago", "just now". For aria-label. */
export function formatAgoLong(at: number, now: number): string {
  if (now - at < 45_000) return "just now";
  return formatDistanceStrict(at, now, { addSuffix: true, roundingMethod: "round" });
}

/**
 * dayKey's answers by zone and time. A list asks for every message's day each time its messages
 * change (buildTimeline), and working one out in a zone is slow: a long thread's 800 replies took
 * tens of milliseconds a change.
 */
const dayKeys = new Map<string, string>();
/** Answers kept at most; past that the store starts over. */
const DAY_KEYS_KEPT = 10_000;

/** "2026-12-07": the calendar day in `timeZone`, for grouping messages by day. */
export function dayKey(at: number, timeZone: string): string {
  const key = `${timeZone} ${at}`;
  let day = dayKeys.get(key);
  if (day === undefined) {
    if (dayKeys.size >= DAY_KEYS_KEPT) dayKeys.clear();
    day = format(zoned(at, timeZone), "yyyy-MM-dd");
    dayKeys.set(key, day);
  }
  return day;
}
