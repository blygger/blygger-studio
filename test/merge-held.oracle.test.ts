/**
 * Law 5 of merge-in for what we read (spec 0.4 §16.17 rules 2 and 3, decision
 * #127; approved by Venkat Rao, session 109, 2026-12-27): for every withdrawn
 * item we hold, Reading shows "merged into …" if and only if its endcap names
 * an item we hold from the same blyg and that item, current, names it in its
 * own changelog's `merged_from`.
 *
 * Contract: §16.17 — `merged_into` is read only on an endcap; the reader acts
 * only when both statements agree, one hop, against its own held copy; an
 * origin is its identity (§12.2), however the document spells it.
 * Model: one subscription to a stranger's blyg holding two items, S and T.
 * Each pass the stranger republishes both, S as a live item, a live item that
 * also carries `merged_into` (ignored), or an endcap whose `merged_into` names
 * T, another id, another blyg, nothing, or is malformed (a string or zero version); and T as live and
 * naming S in its changelog (spelled exactly or loosely), live and naming S at
 * another origin, live and silent, or withdrawn. T's v1 is pinned. S may sit in
 * one of our hoppers, so a live S then withdrawn keeps its last version.
 * Driver: the real importer, reconcileIndex over a fixture origin serving the
 * archive index and both item documents; then the stored row and
 * readingEntries, the function the reading routes call, for S.
 * Refinement: after every pass, S's stored `merged_into` and time, the reading
 * entry's `mergedInto`, and T's changelog as kept (versions and pins), which is
 * what the pointer is checked against.
 * Limits: up to six passes; one subscription, two items, fragments; no feed pass (the index is
 * the reconciliation surface, §13).
 */
import { env } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { reconcileIndex } from '../src/importer/poll.ts';
import { deleteSubscription, getImportedItem, getSubscription } from '../src/importer/store.ts';
import { readingEntries } from '../src/reading-data.ts';
import { BACKGROUND_RULES } from '../src/background.ts';
import { parseMergedInto } from '../src/merge-refs.ts';
import { pinUrl } from '../src/surface.ts';
import type { FetchLike } from '../src/importer/http.ts';

const ELSEWHERE = 'https://elsewhere.example/blyg/';
const S_STATES = ['live', 'live-with-pointer', 'endcap-to-T', 'endcap-to-T-loose', 'endcap-to-other-id', 'endcap-to-other-blyg', 'endcap-bare', 'endcap-malformed', 'endcap-zero-version'] as const;
const T_STATES = ['names-S', 'names-S-loose', 'names-S-elsewhere', 'silent', 'withdrawn'] as const;
type Pass = { s: typeof S_STATES[number]; t: typeof T_STATES[number] };
type Plan = { passes: Pass[]; hopper: boolean };
const plans = fc.record({ passes: fc.array(fc.record({ s: fc.constantFrom(...S_STATES), t: fc.constantFrom(...T_STATES) }), { minLength: 1, maxLength: 6 }), hopper: fc.boolean() });

/**
 * What §16.17 owes after each pass: the stored pointer (as T's version, or a
 * label), the time the row records (the document's own), what Reading shows,
 * and T's changelog as kept (each version, `p` when pinned: v1 is), which is
 * what the pointer is checked against.
 */
function reference({ passes }: Plan): Observation[] {
  return passes.flatMap(({ s, t }, i) => {
    const version = i + 1;
    const stored = s === 'endcap-to-T' || s === 'endcap-to-T-loose' ? `T${version}` : s === 'endcap-to-other-id' ? `other${version}` : s === 'endcap-to-other-blyg' ? `elsewhere${version}` : null;
    const agrees = stored === `T${version}` && (t === 'names-S' || t === 'names-S-loose');
    const kept = t === 'withdrawn' ? null : Array.from({ length: version }, (_, n) => `${n + 1}${n === 0 ? 'p' : ''}`);
    return [{ checkpoint: 'held merged_into', value: stored }, { checkpoint: 'held time', value: true }, { checkpoint: 'held reading pointer', value: agrees ? version : null }, { checkpoint: 'held target changelog', value: kept }];
  });
}

/** A stranger's blyg, fresh per history: one blyg is held once (0.78.0 refuses a second address). */
const blyg = (host: string) => ({ THEIRS: `https://${host}.example/blyg/`, LOOSE: `https://${host.toUpperCase()}.example/blyg` });

function documents(pass: Pass, version: number, { THEIRS, LOOSE }: ReturnType<typeof blyg>) {
  const at = `2026-12-${String(version).padStart(2, '0')}T00:00:00Z`;
  const base = (id: string) => ({ blyg: '0.4', id, version, created: '2026-12-01T00:00:00Z', updated: at, origin: THEIRS, author: { name: 'Friend', url: THEIRS }, content_hash: 'sha256:x', page: `f/${id}/` });
  const log = (merged?: unknown) => Array.from({ length: version }, (_, i) => ({ version: i + 1, at, note: null, ...(i === 0 ? { pinned: true } : {}), ...(i + 1 === version && merged ? { merged_from: [merged] } : {}) }));
  const live = (id: string, text: string) => ({ ...base(id), kind: 'fragment', content_md: text, content_html: `<p>${text}</p>` });
  const endcap = (id: string) => ({ ...base(id), kind: 'withdrawn', content_md: '', content_html: '' });
  const pointer = {
    'endcap-to-T': { origin: THEIRS, id: 't', version }, 'endcap-to-T-loose': { origin: LOOSE, id: 't', version },
    'endcap-to-other-id': { origin: THEIRS, id: 'other', version }, 'endcap-to-other-blyg': { origin: ELSEWHERE, id: 't', version },
    'endcap-malformed': { origin: THEIRS, id: 't', version: 'one' }, 'endcap-zero-version': { origin: THEIRS, id: 't', version: 0 }, 'live-with-pointer': { origin: THEIRS, id: 't', version },
  } as Record<string, unknown>;
  const s = pass.s.startsWith('live')
    ? { ...live('s', `s words ${version}`), changelog: log(), ...(pointer[pass.s] ? { merged_into: pointer[pass.s] } : {}) }
    : { ...endcap('s'), changelog: log(), ...(pointer[pass.s] ? { merged_into: pointer[pass.s] } : {}) };
  const names = { 'names-S': { origin: THEIRS, id: 's', version: 1 }, 'names-S-loose': { origin: LOOSE, id: 's', version: 1 }, 'names-S-elsewhere': { origin: ELSEWHERE, id: 's', version: 1 } } as Record<string, unknown>;
  const t = pass.t === 'withdrawn' ? { ...endcap('t'), changelog: log(names['names-S']) } : { ...live('t', `t words ${version}`), changelog: log(names[pass.t]) };
  return { s, t };
}

// Histories replay in one database, so each run names its own subscription and clears any earlier one of that name.
let runs = 0;
async function driver({ passes, hopper }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const sub = `held-${++runs}`, origins = blyg(`friend-${runs}`);
  try {
    await run(sub, origins, passes, hopper, observe);
  } catch (error) { observe('held operation error', error instanceof Error ? error.message : String(error)); }
}

async function run(sub: string, origins: ReturnType<typeof blyg>, passes: Pass[], hopper: boolean, observe: (checkpoint: string, value: unknown) => void) {
  const { THEIRS } = origins;
  await deleteSubscription(env.DB, sub);
  await env.DB.prepare("INSERT INTO subscriptions (id, kind, origin, feed_url, title, created) VALUES (?, 'blyg', ?, ?, 'Friend', '2026-12-01T00:00:00Z')").bind(sub, THEIRS, `${THEIRS}feed.xml`).run();
  // S in a hopper: withdrawing a live S then keeps its last version, if the origin still serves it pinned (§16.12).
  if (hopper) {
    await env.DB.prepare("INSERT OR IGNORE INTO hoppers (id, name, created) VALUES (?, 'Kept', '2026-12-01T00:00:00Z')").bind(`hop-${sub}`).run();
    await env.DB.prepare("INSERT OR REPLACE INTO hopper_items (hopper_id, subscription_id, remote_id, added_at) VALUES (?, ?, 's', '2026-12-01T00:00:00Z')").bind(`hop-${sub}`, sub).run();
  }
  for (const [i, pass] of passes.entries()) {
    const version = i + 1, docs = documents(pass, version, origins);
    const pinned = Object.fromEntries(Array.from({ length: version }, (_, n) => [pinUrl(THEIRS, null, 's', n + 1), { ...docs.s, version: n + 1 }]));
    const served: Record<string, unknown> = { ...pinned, [`${THEIRS}items/index.json`]: { items: [{ id: 's', version }, { id: 't', version }] }, [`${THEIRS}items/s.json`]: docs.s, [`${THEIRS}items/t.json`]: docs.t };
    const fetchFn: FetchLike = async (url) => ({ ok: url in served, status: url in served ? 200 : 404, url, headers: new Headers(), text: async () => JSON.stringify(served[url] ?? null) });
    await reconcileIndex(env.DB, (await getSubscription(env.DB, sub))!, fetchFn);
    const row = await getImportedItem(env.DB, sub, 's');
    const into = parseMergedInto(row?.merged_into_json);
    observe('held merged_into', into ? `${into.id === 't' && into.origin === THEIRS ? 'T' : into.id === 'other' ? 'other' : 'elsewhere'}${into.version}` : null);
    observe('held time', !!row?.updated && Date.parse(row.updated) === Date.parse(`2026-12-${String(version).padStart(2, '0')}T00:00:00Z`));
    const [entry] = await readingEntries(env.DB, [{ source: 'imported', id: 's', sub, at: null }], BACKGROUND_RULES);
    const shown = entry && 'mergedInto' in entry ? entry.mergedInto : undefined;
    observe('held reading pointer', shown && shown.id === 't' && shown.sub === sub ? shown.version : shown ? -1 : null);
    const target = await env.DB.prepare('SELECT state, changelog_json FROM imported_items WHERE subscription_id = ? AND remote_id = ?').bind(sub, 't').first<{ state: string; changelog_json: string | null }>();
    observe('held target changelog', target?.state === 'current' ? (JSON.parse(target.changelog_json ?? '[]') as { version: number; pinned: boolean }[]).map((e) => `${e.version}${e.pinned ? 'p' : ''}`) : null);
  }
}

const LAW = 'law 5 (held): Reading shows merged into iff the endcap names a held item of the same blyg that names it back';
const check = (_plan: Plan, trace: readonly Observation[], expected: Observation[]) => {
  for (let i = 0; i < expected.length; i++) {
    const mismatch = differs(`${expected[i].checkpoint} ${Math.floor(i / 4) + 1}`, LAW, trace[i], expected[i]);
    if (mismatch) return mismatch;
  }
  return differs('held completion', LAW, trace.length, expected.length) ?? pass;
};

const states = [...S_STATES.map((s) => `source ${s}`), ...T_STATES.map((t) => `target ${t}`), 'pointer shown', 'pointer shown then target withdrawn', 'pointer shown then source republished', 'live source withdrawn, kept by a hopper', 'live source withdrawn, not kept'];
function reached({ passes, hopper }: Plan) {
  const r = new Set<string>();
  let shown = false;
  for (const [i, { s, t }] of passes.entries()) {
    if (i > 0 && passes[i - 1].s.startsWith('live') && !s.startsWith('live')) r.add(hopper ? 'live source withdrawn, kept by a hopper' : 'live source withdrawn, not kept');
    r.add(`source ${s}`); r.add(`target ${t}`);
    const now = (s === 'endcap-to-T' || s === 'endcap-to-T-loose') && (t === 'names-S' || t === 'names-S-loose');
    if (now) r.add('pointer shown');
    if (shown && t === 'withdrawn') r.add('pointer shown then target withdrawn');
    if (shown && s.startsWith('live')) r.add('pointer shown then source republished');
    shown = now;
  }
  return r;
}
const constructed = [
  { name: 'agree, then the target withdraws, then agree again, then the source returns', enters: ['source endcap-to-T', 'target names-S', 'pointer shown', 'target withdrawn', 'pointer shown then target withdrawn', 'source live', 'pointer shown then source republished'],
    build: () => ({ passes: [{ s: 'endcap-to-T', t: 'names-S' }, { s: 'endcap-to-T', t: 'withdrawn' }, { s: 'endcap-to-T', t: 'names-S' }, { s: 'live', t: 'names-S' }] as Pass[], hopper: false }) },
  { name: 'loose spellings of one origin', enters: ['source endcap-to-T-loose', 'target names-S-loose', 'pointer shown'],
    build: () => ({ passes: [{ s: 'endcap-to-T-loose', t: 'names-S' }, { s: 'endcap-to-T', t: 'names-S-loose' }] as Pass[], hopper: false }) },
  { name: 'every statement that does not agree', enters: ['live source withdrawn, not kept', 'source live-with-pointer', 'source endcap-to-other-id', 'source endcap-to-other-blyg', 'source endcap-bare', 'source endcap-malformed', 'source endcap-zero-version'],
    build: () => ({ passes: [{ s: 'live-with-pointer', t: 'names-S' }, { s: 'endcap-to-other-id', t: 'names-S' }, { s: 'endcap-to-other-blyg', t: 'names-S' }, { s: 'endcap-bare', t: 'names-S' }, { s: 'endcap-malformed', t: 'names-S' }, { s: 'endcap-zero-version', t: 'names-S' }] as Pass[], hopper: false }) },
  // A live S in a hopper, then withdrawn into T: the row keeps S's last version and takes the pointer.
  { name: 'a kept source merged into T', enters: ['source live', 'live source withdrawn, kept by a hopper', 'source endcap-to-T', 'pointer shown'],
    build: () => ({ passes: [{ s: 'live', t: 'names-S' }, { s: 'endcap-to-T', t: 'names-S' }] as Pass[], hopper: true }) },
  { name: 'an agreeing pointer against a silent or elsewhere target', enters: ['source endcap-to-T', 'target names-S-elsewhere', 'target silent'],
    build: () => ({ passes: [{ s: 'endcap-to-T', t: 'names-S-elsewhere' }, { s: 'endcap-to-T', t: 'silent' }] as Pass[], hopper: false }) },
];

oracleProperty({
  id: 'merge-held',
  owns: ['src/merge-refs.ts', 'src/reading-data.ts#readingEntries', 'src/importer/transition.ts#transition', 'src/importer/store.ts'],
  law: {
    statement: 'For every sequence of republications of two items S and T held from one blyg, S\'s stored merged_into is the reference its endcap carries (none for a live item or a malformed one), whether or not a hopper keeps S\'s last version, and the row keeps the document\'s time and T\'s changelog with its pins, and Reading shows S as merged into T at that version if and only if the endcap names T on the same blyg, however the origin is spelled, and T is current and names S in its changelog.',
    authority: 'Spec 0.4 §16.17 rules 2 and 3 and §12.2 (decision #127, Fable 5.2, session 109); law 5 approved by Venkat Rao (GitHub vgururao), 2026-12-27.',
    limits: 'One subscription, two fragments, archive-index passes only; the pointer to another blyg is never followed (one hop, the held copy only).',
  },
  histories: { arbitrary: plans, runs: 12, fixedSeeds: [20261227], states, constructed },
  model: reference, driver, reached, check,
  calibrations: [
    { name: 'shown under a withdrawn target', law: LAW, history: { constructed: 'agree, then the target withdraws, then agree again, then the source returns' }, corrupt: (trace) => trace.map((e, i) => (i === 6 ? { ...e, value: 2 } : e)) },
    { name: 'a live item keeps its pointer', law: LAW, history: { constructed: 'every statement that does not agree' }, corrupt: (trace) => trace.map((e, i) => (i === 0 ? { ...e, value: 'T1' } : e)) },
  ],
});
