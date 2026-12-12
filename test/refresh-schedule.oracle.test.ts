/**
 * This oracle owns when the quote-refresh daemon starts a scheduled run:
 * `refreshDue(frequency, tick, timeZone)`, asked on every quarter-hour cron
 * tick, and the Worker's scheduled entry point that asks it and records a run.
 * It owns `src/refresh-schedule.ts#refreshDue` and the quote-refresh part of
 * `src/index.ts#scheduled`.
 *
 * ```ts
 * refreshDue('daily', tick, 'Asia/Kathmandu')  // → true only at the 07:00 local tick
 * refreshDue('weekly', tick, zone)             // → true only at 07:00 local on a Monday
 * refreshDue('every-6-hours', tick, zone)      // → true at 01:00, 07:00, 13:00 and 19:00 local
 * refreshDue('hourly', tick, zone)             // → true at the first tick of every local hour
 * refreshDue('manual', tick, zone)             // → false: manual runs only on Run now
 * worker.scheduled({ scheduledTime, cron: '*' + '/15 * * * *' }, env, ctx)
 * // → one new scheduled run in quote_refresh_runs when due, none otherwise
 * ```
 *
 * Which tick is 07:00 in Kathmandu? The node's cron fires on UTC quarter
 * hours, and Kathmandu is UTC+05:45, so local 07:00 is the 01:15 UTC tick, not
 * an on-the-hour one. For the UTC ticks 01:00, 01:15 and 01:30 a daily
 * schedule there records zero, one and zero runs. A schedule that tests the
 * UTC minute, or the hour alone, runs at the wrong tick or four times an hour.
 *
 * Two parts decide a run. The local tick: the owner's clock (Settings →
 * timezone) at the cron tick, as weekday, hour and minute. The first tick of
 * the hour: a scheduled run starts only at minute 0 local, and only the first
 * time that local time occurs, so each due hour runs once whatever the cron's
 * spacing, and the hour the clocks repeat when they go back runs once.
 *
 * Law "runs when due": for every frequency, time zone and run of consecutive
 * quarter-hour ticks, `refreshDue` is true, and the scheduled entry point
 * records exactly one new scheduled run, exactly when the frequency is not
 * manual, the local minute is 0, the local hour (and for weekly, the weekday)
 * is one the frequency names, and no earlier instant read the same local date
 * and time; at every other tick it records none. Authority: blygger-spec
 * docs/quote-refresh-plan.md §3.2 ("at the hour the Agentic digest already
 * uses (07:00 node time)") and §8.3 (the How often values); §9.6 law 7;
 * Decision by Venkat Rao (GitHub vgururao), 2026-12-07: law 7; Decision by
 * Venkat Rao, 2026-12-11 (session 100): a run due in a repeated local hour runs
 * once. The every-6-hours hours are aligned to 07:00, so all four frequencies
 * share the daily run's hour.
 *
 * How the oracle knows: a history names a frequency, a zone, a first tick and
 * a count of ticks. For the fixed-offset zones the first tick is a local time
 * in the week of 2027-01-04; for the fall-back day it is a UTC quarter hour on
 * 2026-11-01, when Los Angeles goes from −07:00 to −08:00 at 09:00 UTC. The
 * model turns each UTC tick into local time from its own offset table, never
 * from a clock or `Intl`. The driver calls `refreshDue` for each tick, then sets
 * the settings, delivers each tick to the scheduled entry point, waits for its
 * work, and counts the scheduled runs it recorded.
 *
 * Limits: four fixed-offset zones in January 2027 and one daylight-saving
 * transition (Los Angeles, fall back, 2026-11-01). The spring-forward gap is
 * not generated. The entry point also polls and sweeps; nothing in this
 * history subscribes, so those find no work.
 */
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { refreshDue, REFRESH_FREQUENCIES, type RefreshFrequency } from '../src/refresh-schedule.ts';
import worker from '../src/index.ts';
import { putSettings } from '../src/model.ts';

const ZONES = [
  { zone: 'UTC', offset: 0 },
  { zone: 'Asia/Kolkata', offset: 330 },
  { zone: 'Asia/Kathmandu', offset: 345 },
  { zone: 'America/Los_Angeles', offset: -480 },
] as const;
/** Zone 4: Los Angeles on its fall-back day. */
const FALL_BACK = 4, FALL_BACK_START = Date.UTC(2026, 10, 1, 7, 0), FALL_BACK_SWITCH = Date.UTC(2026, 10, 1, 9, 0);
type Plan = { frequency: RefreshFrequency; zone: number; day: number; hour: number; minute: number; count: number };
const plans = fc.record({
  frequency: fc.constantFrom(...REFRESH_FREQUENCIES),
  zone: fc.integer({ min: 0, max: FALL_BACK }),
  day: fc.integer({ min: 0, max: 6 }), // 0 = Monday 2027-01-04; for the fall-back day, unused
  hour: fc.integer({ min: 0, max: 23 }), // for the fall-back day, quarter hours after 07:00 UTC, modulo 16
  minute: fc.constantFrom(0, 15, 30, 45),
  count: fc.integer({ min: 1, max: 5 }),
});

const QUARTER = 15 * 60_000;
/** The model's own offset, minutes east of UTC, for a UTC instant. */
const offsetAt = (zone: number, utc: number) => zone === FALL_BACK ? (utc < FALL_BACK_SWITCH ? -420 : -480) : ZONES[zone].offset;
const zoneName = (zone: number) => zone === FALL_BACK ? 'America/Los_Angeles' : ZONES[zone].zone;
/** The UTC instants of the history's ticks. */
function ticks(plan: Plan): number[] {
  const first = plan.zone === FALL_BACK
    ? FALL_BACK_START + (plan.hour % 16) * QUARTER
    : Date.UTC(2027, 0, 4 + plan.day, plan.hour, plan.minute) - ZONES[plan.zone].offset * 60_000;
  return Array.from({ length: plan.count }, (_, i) => first + i * QUARTER);
}
/** Local wall time of a UTC instant, from the model's offset table: [weekday 0 = Monday, hour, minute, the full stamp]. */
function local(zone: number, utc: number) {
  const d = new Date(utc + offsetAt(zone, utc) * 60_000);
  return { weekday: (d.getUTCDay() + 6) % 7, hour: d.getUTCHours(), minute: d.getUTCMinutes(), stamp: d.toISOString().slice(0, 16) };
}

/** The frequency's due hours, local; weekly also needs Monday. */
const HOURS: Record<Exclude<RefreshFrequency, 'manual'>, readonly number[]> = {
  hourly: Array.from({ length: 24 }, (_, h) => h),
  'every-6-hours': [1, 7, 13, 19],
  daily: [7],
  weekly: [7],
};
function dueAt(plan: Plan, utc: number): boolean {
  if (plan.frequency === 'manual') return false;
  const at = local(plan.zone, utc);
  if (at.minute !== 0 || !HOURS[plan.frequency].includes(at.hour) || (plan.frequency === 'weekly' && at.weekday !== 0)) return false;
  // The second pass of a repeated local time: some earlier instant read the same stamp.
  return !Array.from({ length: 12 }, (_, k) => utc - (k + 1) * QUARTER).some(u => local(plan.zone, u).stamp === at.stamp);
}
type Expected = { due: boolean[]; runs: number[] };
function model(plan: Plan): Expected {
  const due = ticks(plan).map(t => dueAt(plan, t));
  return { due, runs: due.map(d => d ? 1 : 0) };
}

async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const zone = zoneName(plan.zone), instants = ticks(plan);
  // A throw is an observation, so a crashing schedule fails the law rather than the test.
  for (const [i, t] of instants.entries()) {
    try { observe(`due ${i}`, refreshDue(plan.frequency, new Date(t), zone)); } catch (e) { observe(`due ${i}`, `threw: ${e instanceof Error ? e.message : String(e)}`); }
  }
  await putSettings(env.DB, { quote_refresh: plan.frequency, timezone: zone });
  const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM quote_refresh_runs WHERE trigger = 'schedule'").first<{ n: number }>())!.n;
  for (const [i, t] of instants.entries()) {
    try {
      const before = await count(), ctx = createExecutionContext();
      await worker.scheduled({ scheduledTime: t, cron: '*/15 * * * *', noRetry() {} } as ScheduledController, env, ctx);
      await waitOnExecutionContext(ctx);
      observe(`runs ${i}`, (await count()) - before);
    } catch (e) { observe(`runs ${i}`, `threw: ${e instanceof Error ? e.message : String(e)}`); }
  }
}

const LAW = 'runs when due';
const value = (trace: readonly Observation[], checkpoint: string) => trace.find(o => o.checkpoint === checkpoint)?.value;
function check(plan: Plan, trace: readonly Observation[], expected: Expected) {
  for (let i = 0; i < plan.count; i++) {
    const due = differs(`due ${i}`, LAW, value(trace, `due ${i}`), expected.due[i]);
    if (due) return due;
    const runs = differs(`runs ${i}`, LAW, value(trace, `runs ${i}`), expected.runs[i], 'the scheduled entry point recorded a different number of runs');
    if (runs) return runs;
  }
  return pass;
}

const STATES = ['due', 'a due tick with neighbours', 'not due at the hour', 'due off the UTC hour', 'weekly on a Monday', 'weekly on a Tuesday', 'manual at 07:00', 'every 6 hours across midnight', 'repeated hour runs once', 'first pass of a repeated hour'];
function reached(plan: Plan, _trace: readonly Observation[], expected: Expected) {
  const out = new Set<string>(), instants = ticks(plan);
  expected.due.forEach((due, i) => {
    const at = local(plan.zone, instants[i]);
    if (due) out.add('due');
    if (due && i > 0 && i < plan.count - 1) out.add('a due tick with neighbours');
    if (!due && at.minute === 0 && plan.frequency !== 'manual') out.add('not due at the hour');
    if (due && plan.zone !== FALL_BACK && ZONES[plan.zone].offset % 60 !== 0) out.add('due off the UTC hour');
    if (plan.frequency === 'weekly' && at.hour === 7 && at.minute === 0) { if (at.weekday === 0) out.add('weekly on a Monday'); if (at.weekday === 1) out.add('weekly on a Tuesday'); }
    if (plan.frequency === 'manual' && at.hour === 7 && at.minute === 0) out.add('manual at 07:00');
    if (plan.frequency === 'every-6-hours' && at.hour === 1 && at.minute === 0 && due) out.add('every 6 hours across midnight');
    if (plan.zone === FALL_BACK && plan.frequency !== 'manual' && at.hour === 1 && at.minute === 0) out.add(due ? 'first pass of a repeated hour' : 'repeated hour runs once');
  });
  return out;
}

const P = (frequency: RefreshFrequency, zone: number, day: number, hour: number, minute: number, count: number): Plan => ({ frequency, zone, day, hour, minute, count });
const constructed = [
  // Local 06:45, 07:00, 07:15 in Kathmandu are the UTC ticks 01:00, 01:15, 01:30.
  { name: 'daily around 07:00 in Kathmandu', enters: ['due', 'a due tick with neighbours', 'due off the UTC hour'], build: () => P('daily', 2, 3, 6, 45, 3) },
  { name: 'daily at 07:15 in Kolkata', enters: [], build: () => P('daily', 1, 3, 7, 15, 1) },
  { name: 'daily at 08:00 in Los Angeles', enters: ['not due at the hour'], build: () => P('daily', 3, 2, 8, 0, 1) },
  { name: 'weekly at 07:00 on Monday', enters: ['weekly on a Monday', 'due'], build: () => P('weekly', 0, 0, 7, 0, 1) },
  { name: 'weekly at 07:00 on Tuesday', enters: ['weekly on a Tuesday'], build: () => P('weekly', 0, 1, 7, 0, 1) },
  { name: 'manual at 07:00', enters: ['manual at 07:00'], build: () => P('manual', 2, 0, 7, 0, 1) },
  { name: 'every 6 hours at 01:00', enters: ['every 6 hours across midnight', 'due'], build: () => P('every-6-hours', 1, 5, 1, 0, 1) },
  // 08:00 and 09:00 UTC on 2026-11-01 both read 01:00 in Los Angeles.
  { name: 'hourly through the repeated hour', enters: ['first pass of a repeated hour', 'repeated hour runs once'], build: () => P('hourly', FALL_BACK, 0, 4, 0, 5) },
];

oracleProperty({
  id: 'refresh-schedule',
  owns: ['src/refresh-schedule.ts#refreshDue', 'src/index.ts#runScheduledRefresh'],
  law: {
    statement: 'For every frequency, time zone and run of consecutive quarter-hour ticks, refreshDue is true and the scheduled entry point records exactly one new scheduled run exactly when the frequency is not manual, the local minute is 0, the local hour is one the frequency names (hourly: every hour; every 6 hours: 01, 07, 13, 19; daily: 07; weekly: 07 on Mondays) and no earlier instant read the same local date and time; at every other tick it records none.',
    authority: 'blygger-spec docs/quote-refresh-plan.md §3.2 and §8.3; §9.6 law 7; Decision by Venkat Rao (GitHub vgururao), 2026-12-07: law 7; Decision by Venkat Rao, 2026-12-11: a repeated local hour runs once.',
    limits: 'Fixed-offset zones in January 2027 (UTC, Asia/Kolkata, Asia/Kathmandu, America/Los_Angeles) and the Los Angeles fall-back day, 2026-11-01. The spring-forward gap is not generated. Up to five ticks per history.',
  },
  histories: { arbitrary: plans, runs: 60, fixedSeeds: [20261207], states: STATES, constructed },
  resolve: (plan: Plan) => plan, model, driver, reached, check, timeout: 60_000,
  calibrations: [
    { name: 'a missing run', law: LAW, history: { constructed: 'daily around 07:00 in Kathmandu' }, corrupt: trace => trace.map(o => o.checkpoint === 'runs 1' ? { ...o, value: 0 } : o) },
    { name: 'an extra run', law: LAW, history: { constructed: 'daily around 07:00 in Kathmandu' }, corrupt: trace => trace.map(o => o.checkpoint === 'runs 2' ? { ...o, value: 1 } : o) },
    { name: 'a run at the UTC hour', law: LAW, history: { constructed: 'daily around 07:00 in Kathmandu' }, corrupt: trace => trace.map(o => o.checkpoint === 'runs 0' ? { ...o, value: 1 } : o.checkpoint === 'runs 1' ? { ...o, value: 0 } : o) },
    { name: 'weekly any day', law: LAW, history: { constructed: 'weekly at 07:00 on Tuesday' }, corrupt: trace => trace.map(o => o.checkpoint === 'due 0' ? { ...o, value: true } : o) },
    { name: 'the repeated hour run twice', law: LAW, history: { constructed: 'hourly through the repeated hour' }, corrupt: trace => trace.map(o => o.checkpoint === 'runs 4' ? { ...o, value: 1 } : o) },
  ],
});
