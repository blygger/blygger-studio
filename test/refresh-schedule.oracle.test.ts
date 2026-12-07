/**
 * This oracle owns when the quote-refresh daemon starts a scheduled run:
 * `refreshDue(frequency, tick, timeZone)`, asked on every quarter-hour cron
 * tick. It owns `src/refresh-schedule.ts#refreshDue`.
 *
 * ```ts
 * refreshDue('daily', tick, 'Asia/Kathmandu')  // → true only at the 07:00 local tick
 * refreshDue('weekly', tick, zone)             // → true only at 07:00 local on a Monday
 * refreshDue('every-6-hours', tick, zone)      // → true at 01:00, 07:00, 13:00 and 19:00 local
 * refreshDue('hourly', tick, zone)             // → true at the first tick of every local hour
 * refreshDue('manual', tick, zone)             // → false: manual runs only on Run now
 * ```
 *
 * Which tick is 07:00 in Kathmandu? The node's cron fires on UTC quarter
 * hours, and Kathmandu is UTC+05:45, so local 07:00 is the 01:15 UTC tick, not
 * an on-the-hour one. A schedule that tests the UTC minute, or the hour alone,
 * runs at the wrong tick or four times an hour.
 *
 * Two parts decide a run. The local tick: the owner's clock (Settings →
 * timezone) at the cron tick, as weekday, hour and minute. The first tick of
 * the hour: a scheduled run starts only at minute 0 local, so each due hour
 * runs once whatever the cron's spacing.
 *
 * Law "runs when due": for every frequency, time zone and quarter-hour tick,
 * `refreshDue` is true exactly when the frequency is not manual, the local
 * minute is 0, and the local hour (and for weekly, the weekday) is one the
 * frequency names. Authority: blygger-spec docs/quote-refresh-plan.md §3.2
 * ("at the hour the Agentic digest already uses (07:00 node time)") and §8.3
 * (the How often values); §9.6 law 7; Decision by Venkat Rao (GitHub
 * vgururao), 2026-12-07: law 7. The every-6-hours hours are aligned to 07:00,
 * so all four frequencies share the daily run's hour.
 *
 * How the oracle knows: a history names a local tick (zone, a day of the week
 * of 2027-01-04, hour, quarter minute) and a frequency. The driver turns the
 * local tick into the UTC instant the cron would fire at, from the zone's
 * fixed offset, and calls `refreshDue`. The model reads the local tick from
 * the plan, never from a clock.
 *
 * Limits: zones with a fixed offset in January 2027 (UTC, Asia/Kolkata +05:30,
 * Asia/Kathmandu +05:45, America/Los_Angeles −08:00); daylight-saving
 * transitions are not generated.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { refreshDue, REFRESH_FREQUENCIES, type RefreshFrequency } from '../src/refresh-schedule.ts';

const ZONES = [
  { zone: 'UTC', offset: 0 },
  { zone: 'Asia/Kolkata', offset: 330 },
  { zone: 'Asia/Kathmandu', offset: 345 },
  { zone: 'America/Los_Angeles', offset: -480 },
] as const;
type Plan = { frequency: RefreshFrequency; zone: number; day: number; hour: number; minute: number };
const plans = fc.record({
  frequency: fc.constantFrom(...REFRESH_FREQUENCIES),
  zone: fc.integer({ min: 0, max: ZONES.length - 1 }),
  day: fc.integer({ min: 0, max: 6 }), // 0 = Monday 2027-01-04
  hour: fc.integer({ min: 0, max: 23 }),
  minute: fc.constantFrom(0, 15, 30, 45),
});

/** The frequency's due hours, local; weekly also needs Monday. */
const HOURS: Record<Exclude<RefreshFrequency, 'manual'>, readonly number[]> = {
  hourly: Array.from({ length: 24 }, (_, h) => h),
  'every-6-hours': [1, 7, 13, 19],
  daily: [7],
  weekly: [7],
};
function model(plan: Plan): boolean {
  if (plan.frequency === 'manual' || plan.minute !== 0) return false;
  return HOURS[plan.frequency].includes(plan.hour) && (plan.frequency !== 'weekly' || plan.day === 0);
}

function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const { zone, offset } = ZONES[plan.zone];
  const utc = Date.UTC(2027, 0, 4 + plan.day, plan.hour, plan.minute) - offset * 60_000;
  // A throw is an observation, so a crashing schedule fails the law rather than the test.
  try { observe('due', refreshDue(plan.frequency, new Date(utc), zone)); } catch (e) { observe('due', `threw: ${e instanceof Error ? e.message : String(e)}`); }
}

const LAW = 'runs when due';
function check(_plan: Plan, trace: readonly Observation[], expected: boolean) {
  return differs('due', LAW, trace.find(o => o.checkpoint === 'due')?.value, expected) ?? pass;
}

const STATES = ['due', 'not due at the hour', 'due off the UTC hour', 'weekly on a Monday', 'weekly on another day', 'manual at 07:00', 'every 6 hours across midnight'];
function reached(plan: Plan, _trace: readonly Observation[], expected: boolean) {
  const out = new Set<string>();
  if (expected) out.add('due');
  if (!expected && plan.minute === 0 && plan.frequency !== 'manual') out.add('not due at the hour');
  if (expected && ZONES[plan.zone].offset % 60 !== 0) out.add('due off the UTC hour');
  if (plan.frequency === 'weekly' && plan.hour === 7 && plan.minute === 0) out.add(plan.day === 0 ? 'weekly on a Monday' : 'weekly on another day');
  if (plan.frequency === 'manual' && plan.hour === 7 && plan.minute === 0) out.add('manual at 07:00');
  if (plan.frequency === 'every-6-hours' && plan.hour === 1 && plan.minute === 0) out.add('every 6 hours across midnight');
  return out;
}

const P = (frequency: RefreshFrequency, zone: number, day: number, hour: number, minute: number): Plan => ({ frequency, zone, day, hour, minute });
const constructed = [
  { name: 'daily at 07:00 in Kathmandu', enters: ['due', 'due off the UTC hour'], build: () => P('daily', 2, 3, 7, 0) },
  { name: 'daily at 07:15 in Kolkata', enters: [], build: () => P('daily', 1, 3, 7, 15) },
  { name: 'daily at 08:00 in Los Angeles', enters: ['not due at the hour'], build: () => P('daily', 3, 2, 8, 0) },
  { name: 'weekly on Monday and on Tuesday', enters: ['weekly on a Monday', 'due'], build: () => P('weekly', 0, 0, 7, 0) },
  { name: 'weekly on Tuesday', enters: ['weekly on another day'], build: () => P('weekly', 0, 1, 7, 0) },
  { name: 'manual at 07:00', enters: ['manual at 07:00'], build: () => P('manual', 2, 0, 7, 0) },
  { name: 'every 6 hours at 01:00', enters: ['every 6 hours across midnight', 'due'], build: () => P('every-6-hours', 1, 5, 1, 0) },
];

oracleProperty({
  id: 'refresh-schedule',
  owns: ['src/refresh-schedule.ts#refreshDue'],
  law: {
    statement: 'For every frequency, time zone and quarter-hour tick, refreshDue is true exactly when the frequency is not manual, the local minute is 0, and the local hour is one the frequency names (hourly: every hour; every 6 hours: 01, 07, 13, 19; daily: 07; weekly: 07 on Mondays).',
    authority: 'blygger-spec docs/quote-refresh-plan.md §3.2 and §8.3; §9.6 law 7; Decision by Venkat Rao (GitHub vgururao), 2026-12-07: law 7.',
    limits: 'Zones with a fixed offset in January 2027: UTC, Asia/Kolkata, Asia/Kathmandu, America/Los_Angeles. Daylight-saving transitions are not generated.',
  },
  histories: { arbitrary: plans, runs: 300, fixedSeeds: [20261207], states: STATES, constructed },
  resolve: (plan: Plan) => plan, model, driver, reached, check,
  calibrations: [
    { name: 'daily at the UTC hour', law: LAW, history: { constructed: 'daily at 07:00 in Kathmandu' }, corrupt: trace => trace.map(o => o.checkpoint === 'due' ? { ...o, value: false } : o) },
    { name: 'weekly any day', law: LAW, history: { constructed: 'weekly on Tuesday' }, corrupt: trace => trace.map(o => o.checkpoint === 'due' ? { ...o, value: true } : o) },
  ],
});
