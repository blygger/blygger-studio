// When the quote-refresh daemon runs (blygger-spec docs/quote-refresh-plan.md
// §8.3): read from the clock on the quarter-hour cron, like the Agentic digest,
// so a quiet node keeps no record of when it last ran.

import { DIGEST_HOUR } from "./agentic-schedule.ts";

export const REFRESH_FREQUENCIES = ["manual", "hourly", "every-6-hours", "daily", "weekly"] as const;
export type RefreshFrequency = (typeof REFRESH_FREQUENCIES)[number];

/**
 * Whether the quarter-hour tick at `at` starts a scheduled run at this
 * frequency, in `timeZone`: the first tick of every hour; of 01:00, 07:00,
 * 13:00 and 19:00; of 07:00 each day; or of 07:00 on Mondays. Never for
 * manual, which runs only when the owner presses Run now.
 *
 * Once per local time: when the clocks go back, the repeated hour's ticks read
 * a local time that an earlier tick already read, and a run due then starts on
 * the first pass only (Venkat, session 100).
 */
export function refreshDue(frequency: RefreshFrequency, at: Date, timeZone: string): boolean {
  if (frequency === "manual") return false;
  const parts = localParts(at, timeZone);
  if (Number(parts.minute) >= 15) return false;
  const hour = Number(parts.hour);
  const due = frequency === "hourly"
    || (frequency === "every-6-hours" ? hour % 6 === DIGEST_HOUR % 6 : hour === DIGEST_HOUR && (frequency === "daily" || parts.weekday === "Mon"));
  return due && !repeated(at, timeZone, parts);
}

const formatters = new Map<string, Intl.DateTimeFormat>();
/** The local wall-clock fields of `at` in `timeZone`. */
function localParts(at: Date, timeZone: string): Record<string, string> {
  let format = formatters.get(timeZone);
  if (!format) formatters.set(timeZone, format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" }));
  return Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
}

/** Offsets move by at most three hours at once; every zone in use today moves by an hour or less. */
const MAX_SHIFT_MINUTES = 180;
/** Whether an earlier instant, within a clock shift, read the same local date and time. */
function repeated(at: Date, timeZone: string, parts: Record<string, string>): boolean {
  const wall = (p: Record<string, string>) => `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  const now = wall(parts);
  for (let back = 15; back <= MAX_SHIFT_MINUTES; back += 15) {
    if (wall(localParts(new Date(at.getTime() - back * 60_000), timeZone)) === now) return true;
  }
  return false;
}
