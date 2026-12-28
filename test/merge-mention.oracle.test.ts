/**
 * Law 4 of merge-in (spec 0.4 §16.17 rule 4, decision #127; approved by
 * Venkat Rao, session 109, 2026-12-27): an inbound mention whose source names
 * one of our versions in `merged_from` has relation `merge` and is a notice
 * when that version is pinned, and fails when it is not.
 *
 * Contract: §15.4 step 4's order — `stub`, `transclusion`, `fork`, then
 * `merge`, then `source` and `link` — and §16.17: every version `merged_from`
 * names must be pinned here, since only the receiver knows its pins. A
 * `merge` is a notice (§15.5): never in the public responses list.
 * Model: our item with one to three published versions, some pinned; a
 * stranger's item document that may carry `stub_of` and `forked_from` naming
 * us and `merged_from` entries naming versions of us (some missing, some
 * unpinned) or of another item, spread over changelog entries. Each entry takes
 * one of eight wire forms: well formed; another item; our origin spelled
 * without its trailing slash and with an upper-case host (still ours, §12.2);
 * the version as a string, zero or a fraction; no origin; not an object. A
 * changelog entry may also be null or carry a `merged_from` that is not a list.
 * Only well-formed references to our item count (§5.9).
 * Driver: the real receive path, upsertInbound then verifyMention, with the
 * source served by a fixture fetch at its own item-document URL; the public
 * responses list through listPublicResponses.
 * Refinement: the verdict's status and relation, and whether the mention is
 * listed as a public response.
 * Limits: no `transclusions[]`, `generated[]` or `links[]` in the source (their
 * ranks are covered by fork.test.ts and the link tests); one source per item.
 */
import { env } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { apiJson, createAndPublish, login } from './helpers.ts';
import { upsertInbound, listPublicResponses } from '../src/mentions/store.ts';
import { verifyMention } from '../src/mentions/receive.ts';
import type { FetchLike } from '../src/importer/http.ts';

const OURS = 'https://example.com/blyg/';
const THEIRS = 'https://friend.example/blyg/';
const FORMS = ['ok', 'other', 'loose-origin', 'string-version', 'zero-version', 'fraction-version', 'no-origin', 'not-object'] as const;
type Form = typeof FORMS[number];
type Entry = { version: number; form: Form };
type Plan = { versions: number; pinned: boolean[]; stub: boolean; fork: number | null; merged: Entry[][]; junk: 'none' | 'null-entry' | 'not-a-list' };
/** The entries that name our item, as §5.9 reads a reference. */
const ours = (plan: Plan) => plan.merged.flat().filter((m) => m.form === 'ok' || m.form === 'loose-origin');
const plans = fc.record({
  versions: fc.integer({ min: 1, max: 3 }),
  pinned: fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
  stub: fc.boolean(),
  fork: fc.option(fc.integer({ min: 1, max: 4 }), { nil: null }),
  merged: fc.array(fc.array(fc.record({ version: fc.integer({ min: 1, max: 4 }), form: fc.constantFrom(...FORMS) }), { maxLength: 3 }), { maxLength: 2 }),
  junk: fc.constantFrom('none' as const, 'null-entry' as const, 'not-a-list' as const),
});

/** What the receiver owes for a plan, from §15.4 and §16.17 alone. */
function reference(plan: Plan): Observation[] {
  const pinned = (v: number) => v <= plan.versions && plan.pinned[v - 1];
  const named = ours(plan).map((m) => m.version);
  const relation = plan.stub ? 'stub' : plan.fork !== null ? 'fork' : named.length ? 'merge' : null;
  const verified = relation === 'stub' || (relation === 'fork' && pinned(plan.fork!)) || (relation === 'merge' && named.every(pinned));
  return [{ checkpoint: 'merge mention verdict', value: { status: verified ? 'verified' : 'failed', relation: verified ? relation : null } }, { checkpoint: 'merge mention listed', value: verified && relation !== 'merge' }];
}

async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const cookie = await login();
  const target = await createAndPublish(cookie, 'v1');
  for (let v = 2; v <= plan.versions; v++) {
    const rev = (await apiJson(cookie, 'GET', `/blyg/api/items/${target}`)).json.revision;
    await apiJson(cookie, 'PATCH', `/blyg/api/items/${target}`, { contentMd: `v${v}`, expectedRevision: rev });
    await apiJson(cookie, 'POST', `/blyg/api/items/${target}/publish`, {});
  }
  for (let v = 1; v <= plan.versions; v++) if (plan.pinned[v - 1]) await apiJson(cookie, 'PUT', `/blyg/api/items/${target}/versions/${v}/pin`);
  const ref = (version: number) => ({ origin: OURS, id: target, version });
  const wire = ({ version, form }: Entry): unknown => {
    switch (form) {
      case 'ok': return ref(version);
      case 'other': return { ...ref(version), id: 'someone-else' };
      case 'loose-origin': return { ...ref(version), origin: 'https://EXAMPLE.com/blyg' };
      case 'string-version': return { ...ref(version), version: String(version) };
      case 'zero-version': return { ...ref(version), version: 0 };
      case 'fraction-version': return { ...ref(version), version: version + 0.5 };
      case 'no-origin': return { id: target, version };
      case 'not-object': return version;
    }
  };
  const junk = plan.junk === 'null-entry' ? [null] : plan.junk === 'not-a-list' ? [{ version: 9, at: '2026-12-03T00:00:00Z', note: null, merged_from: ref(1) }] : [];
  const sourceId = `src-${target}`;
  const docUrl = `${THEIRS}items/${sourceId}.json`;
  const doc = {
    blyg: '0.4', id: sourceId, kind: 'thread', origin: THEIRS, version: plan.merged.length + 1, content_md: 'their own words', content_html: '<p>their own words</p>',
    ...(plan.stub ? { stub_of: ref(1) } : {}),
    ...(plan.fork !== null ? { forked_from: ref(plan.fork) } : {}),
    changelog: [{ version: 1, at: '2026-12-01T00:00:00Z', note: null }, ...plan.merged.map((entry, i) => ({ version: i + 2, at: '2026-12-02T00:00:00Z', note: null, ...(entry.length ? { merged_from: entry.map(wire) } : {}) })), ...junk],
  };
  const fetchFn: FetchLike = async (url) => ({ ok: url === docUrl, status: url === docUrl ? 200 : 404, url, headers: new Headers(), text: async () => (url === docUrl ? JSON.stringify(doc) : '') });
  try {
    const row = await upsertInbound(env.DB, docUrl, `${OURS}t/${target}/`, target);
    const verdict = await verifyMention(env.DB, row.id, docUrl, target, OURS, fetchFn);
    observe('merge mention verdict', { status: verdict.status, relation: verdict.status === 'verified' ? verdict.relation : null });
    observe('merge mention listed', (await listPublicResponses(env.DB, target)).some((r) => r.source === docUrl));
  } catch (error) { observe('merge mention error', error instanceof Error ? error.message : String(error)); }
}

const LAW = 'law 4: a merge mention is a notice when every named version is pinned, and fails otherwise';
const check = (_plan: Plan, trace: readonly Observation[], expected: Observation[]) => {
  for (let i = 0; i < expected.length; i++) {
    const mismatch = differs(expected[i].checkpoint, LAW, trace[i], expected[i]);
    if (mismatch) return mismatch;
  }
  return differs('merge mention completion', LAW, trace.length, expected.length) ?? pass;
};

const states = ['merge verified', 'merge refused unpinned', 'merge refused missing', 'fork outranks merge', 'stub outranks merge', ...FORMS.filter((f) => f !== 'ok').map((f) => `${f} entry`), 'null changelog entry', 'merged_from not a list', 'only malformed entries'];
function reached(plan: Plan) {
  const r = new Set<string>(), named = ours(plan);
  const pinned = (v: number) => v <= plan.versions && plan.pinned[v - 1];
  if (!plan.stub && plan.fork === null && named.length) {
    if (named.every((m) => pinned(m.version))) r.add('merge verified');
    if (named.some((m) => m.version <= plan.versions && !plan.pinned[m.version - 1])) r.add('merge refused unpinned');
    if (named.some((m) => m.version > plan.versions)) r.add('merge refused missing');
  }
  if (named.length && plan.fork !== null && !plan.stub) r.add('fork outranks merge');
  if (named.length && plan.stub) r.add('stub outranks merge');
  for (const m of plan.merged.flat()) if (m.form !== 'ok') r.add(`${m.form} entry`);
  if (plan.junk === 'null-entry') r.add('null changelog entry');
  if (plan.junk === 'not-a-list') r.add('merged_from not a list');
  if (plan.merged.flat().length && !named.length && !plan.stub && plan.fork === null) r.add('only malformed entries');
  return r;
}
const base: Plan = { versions: 2, pinned: [true, false, false], stub: false, fork: null, merged: [], junk: 'none' };
const one = (form: Form, version = 1): Entry[][] => [[{ version, form }]];
const constructed = [
  { name: 'a pinned merge', enters: ['merge verified'], build: () => ({ ...base, merged: one('ok') }) },
  { name: 'one of two named is unpinned', enters: ['merge refused unpinned'], build: () => ({ ...base, merged: [[{ version: 1, form: 'ok' as const }], [{ version: 2, form: 'ok' as const }]] }) },
  { name: 'a missing version', enters: ['merge refused missing'], build: () => ({ ...base, merged: one('ok', 4) }) },
  { name: 'fork first', enters: ['fork outranks merge'], build: () => ({ ...base, fork: 1, merged: one('ok', 2) }) },
  { name: 'stub first', enters: ['stub outranks merge'], build: () => ({ ...base, stub: true, merged: one('ok', 2) }) },
  { name: 'our origin spelled loosely', enters: ['loose-origin entry', 'merge verified'], build: () => ({ ...base, merged: one('loose-origin') }) },
  // Each malformed form alone names nothing; beside an unpinned version, it must not hide that one.
  ...FORMS.filter((f) => f !== 'ok' && f !== 'loose-origin').map((form) => ({ name: `only a ${form} entry`, enters: [`${form} entry`, 'only malformed entries'], build: () => ({ ...base, merged: one(form) }) })),
  { name: 'junk beside a pinned merge', enters: ['null changelog entry', 'merge verified'], build: () => ({ ...base, merged: one('ok'), junk: 'null-entry' as const }) },
  { name: 'merged_from that is not a list', enters: ['merged_from not a list', 'merge verified'], build: () => ({ ...base, merged: one('ok'), junk: 'not-a-list' as const }) },
];

oracleProperty({
  id: 'merge-mention',
  owns: ['src/mentions/receive.ts#relationTo', 'src/mentions/receive.ts#mergedVersions', 'src/mentions/receive.ts#verifyMention', 'src/merge-refs.ts', 'src/mentions/store.ts#listPublicResponses'],
  law: {
    statement: 'For every inbound mention whose source changelog names versions of our item in merged_from (and no stub_of or forked_from naming it), the relation is merge, and it verifies, as a notice never listed among public responses, exactly when every named version exists here and is pinned; stub_of and forked_from naming the item outrank it.',
    authority: 'Spec 0.4 §15.4 step 4 and §16.17 rule 4 (decision #127, Fable 5.2, session 109); law 4 approved by Venkat Rao (GitHub vgururao), 2026-12-27.',
    limits: 'Sources carrying no transclusions[], generated[] or links[]; one source document per target; a single receiving origin; the eight entry forms and two changelog shapes named above.',
  },
  histories: { arbitrary: plans, runs: 24, fixedSeeds: [20261227], states, constructed },
  model: reference, driver, reached, check,
  calibrations: [
    { name: 'unpinned merge verifies', law: LAW, history: { constructed: 'one of two named is unpinned' }, corrupt: (trace) => trace.map((e) => e.checkpoint === 'merge mention verdict' ? { ...e, value: { status: 'verified', relation: 'merge' } } : e) },
    { name: 'merge listed as a response', law: LAW, history: { constructed: 'a pinned merge' }, corrupt: (trace) => trace.map((e) => e.checkpoint === 'merge mention listed' ? { ...e, value: true } : e) },
  ],
});
