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
 */
export function refreshDue(frequency: RefreshFrequency, at: Date, timeZone: string): boolean {
  if (frequency === "manual") return false;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit", weekday: "short" }).formatToParts(at).map((p) => [p.type, p.value]));
  if (Number(parts.minute) >= 15) return false;
  const hour = Number(parts.hour);
  if (frequency === "hourly") return true;
  if (frequency === "every-6-hours") return hour % 6 === DIGEST_HOUR % 6;
  return hour === DIGEST_HOUR && (frequency === "daily" || parts.weekday === "Mon");
}
