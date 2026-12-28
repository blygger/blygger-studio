/**
 * Merge-in (spec 0.4 §16.17, decision #127; laws approved by Venkat Rao,
 * session 109, 2026-12-27). Laws 1, 2, 3 and 5 of the five; law 4, the
 * inbound `merge` mention, is in merge-mention.oracle.test.ts.
 *
 * Contract: §16.17 — `merged_from` on a changelog entry names pinned versions
 * and never changes; `merged_into` on an endcap is honoured only when the named
 * version names the item; readers show the pointer only when both agree and the
 * absorbing item is not withdrawn. The studio design Venkat approved adds: a
 * merge is pending in the working copy until the next publish, and restoring
 * the working copy cancels it.
 * Model: a target T and two sources, S (a thread) on this blyg and R on
 * another, all published, and Q, an item of ours a version of S may quote. The reference (merge-in-reference.ts) keeps S's versions, pins and
 * text, T's versions with what each names, T's working copy, the pending merges
 * (one per source), and S's pointer. R, at another origin but with S's id (an item is its origin and id together), has three versions, 1 and 3 pinned.
 * History grammar: merge a version of S (usually pinned, sometimes not), merge a
 * version of R, merge T into itself, merge into a missing item, merge a
 * malformed source (an ftp: origin), publish T, restore T's current version,
 * publish S (quoting Q or not), pin S, withdraw S with no pointer or a pointer to any version of T
 * (one past the last included), to T's id at another blyg, or to S itself,
 * withdraw T. T's v1 is pinned at the start. Up to twelve
 * actions.
 * Driver: the real Worker and D1 through SELF with the owner cookie. A merge of
 * R calls mergeIntoWorkingCopy, the module the route calls, with R's origin
 * served by a fixture fetch; the reading entry comes from readingEntries, the
 * function the reading routes call.
 * Refinement: after every action, compare the status the owner saw and whether
 * a refusal said why, T's
 * changelog `merged_from` per version (and that R's entries carry `cited`),
 * T's pending merges and working copy (a quote's attribution link named by the
 * item it points at), whether each named version is pinned, S's document kind
 * and `merged_into`, the "Merged into" line on S's public page (its link and
 * version), the reading entry's `mergedInto`, and T's queued outbound
 * mentions (§16.17 rule 4: a published remote merge is a mention to R).
 * Limits: T a fragment and S a thread; serial owner actions; R reached only through the module
 * (the route's real fetch has no network here). Held copies of a stranger's
 * items are merge-held.oracle.test.ts; law 4 is merge-mention.oracle.test.ts.
 */
import { env } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { apiJson, createAndPublish, getPublic, login } from './helpers.ts';
import { initial, reference, REMOTE_PINNED, remoteText, resolveInstructions, step, type Plan, type Snapshot } from './merge-in-reference.ts';
import { readingEntries } from '../src/reading-data.ts';
import { BACKGROUND_RULES } from '../src/background.ts';
import { OWN_SUBSCRIPTION } from '../src/own-subscription.ts';
import { mergeIntoWorkingCopy } from '../src/merge.ts';
import { getItem } from '../src/model.ts';
import { pinnedVersionUrl } from '../src/fork.ts';
import type { FetchLike } from '../src/importer/http.ts';

const OURS = 'https://example.com/blyg/';
const THEIRS = 'https://friend.example/blyg/';
const instruction = fc.record({ choice: fc.nat(32), version: fc.nat(30), pointer: fc.nat(30) });
const histories = fc.record({ instructions: fc.array(instruction, { minLength: 1, maxLength: 12 }) });

/** R as its origin serves it: a pinned version's document, and 404 for an unpinned one (§8). */
// R carries S's id: an item is its origin and id together, so a merge of S must leave R's pending entry alone.
const remote = (REMOTE_ID: string): FetchLike => async (url) => {
  const v = REMOTE_PINNED.find((n) => url === pinnedVersionUrl({ origin: THEIRS, id: REMOTE_ID, version: n }));
  const body = v && JSON.stringify({ blyg: '0.4', id: REMOTE_ID, kind: 'fragment', version: v, at: '2026-12-01T00:00:00Z', note: null, pinned: true, origin: THEIRS, author: { name: 'Friend', url: THEIRS }, content_md: remoteText(v), content_html: `<p>${remoteText(v)}</p>`, content_hash: 'sha256:x' });
  return { ok: !!body, status: body ? 200 : 404, url, headers: new Headers(), text: async () => body || '' };
};
const STATUS = { conflict: 409, 'invalid-input': 400 } as Record<string, number>;

async function driver({ actions }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const cookie = await login();
  const state = initial();
  const revision = async (id: string) => (await apiJson(cookie, 'GET', `/blyg/api/items/${id}`)).json.revision as number;
  let s = '', t = '', q = '';
  // A reference as the labels the model uses: S or R and the version, or "?" for anything else.
  const labelOf = (r: { origin?: string; id?: string; version?: number }) => (r.origin === OURS && r.id === s ? `S${r.version}` : r.origin === THEIRS && r.id === s ? `R${r.version}` : '?');
  const versionOf = (r: { origin?: string; id?: string; version?: number }, id: string) => (r.origin === OURS && r.id === id ? r.version! : -1);
  // The attribution line a merge writes for a quote of Q, as the model names it.
  const named = (md: string) => md.replace(/— quoted from \[[^\]]*\]\(([^)]*)\)/g, (_, url: string) => `— quoted from ${url === `${OURS}f/${q}/` ? 'Q' : url}`);
  async function snapshot(status: number | null, explained = false): Promise<Snapshot> {
    const tDoc = await (await getPublic(`/blyg/items/${t}.json`)).json<any>();
    const targetHistory = (tDoc.changelog as any[]).map((e) => ({ version: e.version, mergedFrom: (e.merged_from ?? []).map((r: any) => labelOf(r) + (r.cited?.retrieved ? '+cited' : '')) })).sort((a, b) => a.version - b.version);
    const namedPinned: boolean[] = [];
    for (const entry of tDoc.changelog as any[]) for (const r of entry.merged_from ?? []) {
      namedPinned.push(labelOf(r).startsWith('S') ? (await getPublic(`/blyg/items/${s}/v${r.version}.json`)).status === 200 : REMOTE_PINNED.includes(r.version));
    }
    const owner = (await apiJson(cookie, 'GET', `/blyg/api/items/${t}`)).json;
    const sDoc = await (await getPublic(`/blyg/items/${s}.json`)).json<any>();
    const pointer = sDoc.merged_into ? versionOf(sDoc.merged_into, t) : null;
    const page = await (await getPublic(`/blyg/t/${s}/`)).text();
    const line = /class="merged-into">Merged into <a href="([^"]*)">[^<]*<\/a> at v(\d+)\./.exec(page);
    const outbound = (await env.DB.prepare('SELECT target, target_version FROM mentions_out WHERE item_id = ? ORDER BY target').bind(t).all<{ target: string; target_version: number | null }>()).results
      .map((r) => `${r.target.startsWith(THEIRS) && r.target.includes(s) ? 'R' : r.target}${r.target_version}`);
    const [entry] = await readingEntries(env.DB, [{ source: 'own', id: s, sub: OWN_SUBSCRIPTION, at: null }], BACKGROUND_RULES);
    const into = entry && 'mergedInto' in entry ? entry.mergedInto : undefined;
    return {
      status, explained, targetHistory, namedPinned,
      pending: (owner.mergePending as any[]).map(labelOf), working: named(owner.contentMd as string),
      sourceDoc: { withdrawn: sDoc.kind === 'withdrawn', mergedInto: pointer },
      pageLink: line ? { to: line[1] === `${OURS}f/${t}/` ? 'T' : line[1], version: Number(line[2]) } : null,
      readingPointer: into ? versionOf(into, t) : null, outbound,
    };
  }
  try {
    q = await createAndPublish(cookie, 'quoted words');
    // S is a thread, so a version of it may quote Q (a fragment quotes nothing).
    const created = await apiJson(cookie, 'POST', '/blyg/api/items', { contentMd: 'source words 0', kind: 'thread' });
    s = created.json.id;
    const published = await apiJson(cookie, 'POST', `/blyg/api/items/${s}/publish`, {});
    if (created.status !== 201 || published.status !== 200) throw new Error(`S failed: ${created.status} ${published.status}`);
    t = await createAndPublish(cookie, 'target words');
    // T's v1 is pinned, so a self-merge is refused for being one, not for an unpinned version.
    const pin = await apiJson(cookie, 'PUT', `/blyg/api/items/${t}/versions/1/pin`, { expectedRevision: await revision(t) });
    if (pin.status !== 200) throw new Error(`pin failed: ${pin.status}`);
    observe('merge state', await snapshot(null));
    for (const action of actions) {
      // A refusal says why: the API's message (not the bare fallback), or the module's reason.
      let res: { status: number; json?: any }, explained: boolean | undefined;
      switch (action.op) {
        case 'merge': res = await apiJson(cookie, 'POST', `/blyg/api/items/${t}/merge`, { source: { origin: OURS, id: s, version: action.version }, expectedRevision: await revision(t) }); break;
        case 'mergeSelf': res = await apiJson(cookie, 'POST', `/blyg/api/items/${t}/merge`, { source: { origin: OURS, id: t, version: 1 }, expectedRevision: await revision(t) }); break;
        case 'mergeMissing': res = await apiJson(cookie, 'POST', `/blyg/api/items/no-such-item/merge`, { source: { origin: OURS, id: s, version: 1 }, expectedRevision: await revision(t) }); break;
        // A URL, so the schema admits it, but not an http(s) origin, which §5.9 requires.
        case 'mergeBadSource': res = await apiJson(cookie, 'POST', `/blyg/api/items/${t}/merge`, { source: { origin: 'ftp://example.com/blyg/', id: s, version: 1 }, expectedRevision: await revision(t) }); break;
        case 'mergeRemote': {
          // The module the route calls, with the stranger's origin served by a fixture.
          const merged = await mergeIntoWorkingCopy(env.DB, (await getItem(env.DB, t))!, { origin: THEIRS, id: s, version: action.version! }, OURS, 'Mine', remote(s), new Date().toISOString(), async (o, id) => `${o}f/${id}/`, false);
          res = { status: merged.ok ? 200 : STATUS[merged.status] ?? 500 };
          explained = !merged.ok && merged.reason.length > 0;
          break;
        }
        case 'publishT': res = await apiJson(cookie, 'POST', `/blyg/api/items/${t}/publish`, {}); break;
        case 'restoreT': res = await apiJson(cookie, 'POST', `/blyg/api/items/${t}/restore`, { version: state.t.length, expectedRevision: await revision(t) }); break;
        case 'publishS': {
          const edit = await apiJson(cookie, 'PATCH', `/blyg/api/items/${s}`, { contentMd: `source words ${state.sEdits + 1}${action.quote ? `\n\n![[${q}]]` : ''}`, expectedRevision: await revision(s) });
          res = edit.status === 200 ? await apiJson(cookie, 'POST', `/blyg/api/items/${s}/publish`, {}) : edit;
          break;
        }
        case 'pinS': res = await apiJson(cookie, 'PUT', `/blyg/api/items/${s}/versions/${action.version}/pin`, { expectedRevision: await revision(s) }); break;
        case 'withdrawS': {
          const p = action.pointer;
          const into = !p ? undefined : p.to === 'T' ? { origin: OURS, id: t, version: p.version } : p.to === 'foreign' ? { origin: THEIRS, id: t, version: p.version } : { origin: OURS, id: s, version: 1 };
          res = await apiJson(cookie, 'POST', `/blyg/api/items/${s}/withdraw`, { expectedRevision: await revision(s), ...(into ? { mergedInto: into } : {}) });
          break;
        }
        case 'withdrawT': res = await apiJson(cookie, 'POST', `/blyg/api/items/${t}/withdraw`, { expectedRevision: await revision(t) }); break;
      }
      step(state, action);
      observe('merge state', await snapshot(res.status, explained ?? (typeof res.json?.message === 'string' && res.json.message !== 'request failed')));
    }
  } catch (error) { observe('merge operation error', error instanceof Error ? error.message : String(error)); }
}

// Each field is judged under the law that speaks about it.
const LAWS: Record<keyof Snapshot, string> = {
  status: 'merge refusals',
  explained: 'merge refusals say why',
  targetHistory: 'law 1: merged_from names exactly the merged versions, immutably',
  namedPinned: 'law 1: merged versions are pinned',
  working: 'merge: the pinned text lands at the bottom of the working copy, and restore brings back the published text',
  pending: 'law 2: a discarded merge is never recorded',
  sourceDoc: 'law 3: merged_into only when acknowledged, dropped on republish',
  pageLink: 'law 5: the public page shows the pointer, linking T at the named version, iff both agree',
  readingPointer: 'law 5: Reading shows the pointer iff both agree',
  outbound: 'law 4 (sending): a published remote merge is a mention to its origin',
};
const check = (_plan: Plan, trace: readonly Observation[], expected: Observation[]) => {
  for (let i = 0; i < trace.length; i++) {
    const actual = trace[i], owed = expected[i];
    if (!owed || actual.checkpoint !== owed.checkpoint) return differs(actual.checkpoint, 'merge completion', actual, owed) ?? pass;
    const a = actual.value as Snapshot, e = owed.value as Snapshot;
    for (const field of Object.keys(LAWS) as (keyof Snapshot)[]) {
      const mismatch = differs(`${actual.checkpoint} ${i}: ${field}`, LAWS[field], a[field], e[field]);
      if (mismatch) return mismatch;
    }
  }
  return differs('merge completion', 'merge completion', trace.length, expected.length) ?? pass;
};

const law = {
  statement: 'For every serial history of merging a version of S into T, publishing and restoring T, publishing and pinning S, withdrawing S with or without a pointer, and withdrawing T: a merge of an unpinned version, into a missing item or from a malformed source is refused, and every refusal says why; a merge appends the source as a fork copies it, its quotes linking the quoted item\'s page; each T version names exactly the merges pending when it was published, each pinned, and no later act changes that; a restored working copy records none; S carries merged_into only when the named T version names S, refusal otherwise, and loses it on republish; the public page and Reading show the pointer, at its version and linking T, iff S is withdrawn with it and T is public; and once T publishes a remote merge, T has a mention queued to that item.',
  authority: 'Spec 0.4 §16.17 (decision #127, Fable 5.2, session 109); laws 1, 2, 3 and 5 approved by Venkat Rao (GitHub vgururao), 2026-12-27, with the studio design (pending merge in the working copy, restore cancels it); every merge refusal says why (a specific message, not the generic fallback), approved by Venkat Rao the same day.',
  limits: 'T a fragment and S a thread, serial owner actions, one own and one remote source; the remote source reached through mergeIntoWorkingCopy with a fixture origin. Held copies are merge-held.oracle.test.ts; law 4 is merge-mention.oracle.test.ts.',
};

const states = ['merge refused unpinned', 'merge pending', 'merge recorded', 'merge cancelled by restore', 'later publish keeps entry', 'merge replaced by a later version', 'self merge refused', 'remote merge recorded', 'remote merge refused unpinned', 'pointer accepted', 'pointer refused unacknowledged', 'pointer refused missing', 'pointer refused foreign', 'pointer refused self', 'pointer dropped on republish', 'pointer hidden by withdrawn target', 'pointer shown again after republish of target', 'merge into a missing item', 'merge of a malformed source', 'quoting source merged'];
function reached({ actions }: Plan, trace: readonly Observation[]) {
  const done = trace.filter((entry) => entry.checkpoint === 'merge state').length - 1;
  const r = new Set<string>(), m = initial();
  for (const [i, a] of actions.entries()) {
    if (i >= done) break;
    const before = { pending: m.pending.map((p) => p.src), recorded: m.t.some((v) => v.mergedFrom.length), tStatus: m.tStatus, pointer: m.sPointer, tVersions: m.t.length };
    const status = step(m, a);
    if (a.op === 'merge' && status === 400) r.add('merge refused unpinned');
    if ((a.op === 'merge' || a.op === 'mergeRemote') && status === 200) r.add('merge pending');
    if ((a.op === 'merge' || a.op === 'mergeRemote') && status === 200 && before.pending.includes(a.op === 'merge' ? 'S' : 'R')) r.add('merge replaced by a later version');
    if (a.op === 'mergeSelf' && status === 400) r.add('self merge refused');
    if (a.op === 'mergeMissing') r.add('merge into a missing item');
    if (a.op === 'mergeBadSource') r.add('merge of a malformed source');
    if (a.op === 'merge' && status === 200 && m.s[a.version! - 1].text.includes('quoted from')) r.add('quoting source merged');
    if (a.op === 'mergeRemote' && status === 400) r.add('remote merge refused unpinned');
    if (a.op === 'publishT' && before.pending.length) r.add('merge recorded');
    if (a.op === 'publishT' && before.pending.includes('R')) r.add('remote merge recorded');
    if (a.op === 'publishT' && !before.pending.length && before.recorded) r.add('later publish keeps entry');
    if (a.op === 'restoreT' && before.pending.length) r.add('merge cancelled by restore');
    if (a.op === 'withdrawS' && a.pointer && status === 200) r.add('pointer accepted');
    if (a.op === 'withdrawS' && status === 400) {
      const p = a.pointer!;
      r.add(p.to === 'foreign' ? 'pointer refused foreign' : p.to === 'self' ? 'pointer refused self' : p.version > before.tVersions ? 'pointer refused missing' : 'pointer refused unacknowledged');
    }
    if (a.op === 'publishS' && before.pointer) r.add('pointer dropped on republish');
    if (a.op === 'withdrawT' && m.sPointer && m.sStatus === 'withdrawn') r.add('pointer hidden by withdrawn target');
    if (a.op === 'publishT' && before.tStatus === 'withdrawn' && m.sPointer && m.sStatus === 'withdrawn') r.add('pointer shown again after republish of target');
  }
  return r;
}

// Choices index the legal op list in resolveInstructions: merge 0, publishT 1,
// publishS 2, mergeRemote 3, mergeSelf 4, then pinS (while S has an unpinned
// version), withdrawS (while S is public), withdrawT and restoreT (while T is
// public). A withdrawS pointer token p means none (p%5 = 0), a version of T
// ((p % (versions + 1)) + 1, so one past the last is missing) for 1 and 2,
// another blyg's item for 3, and S itself for 4.
const I = (choice: number, version = 0, pointer = 0) => ({ choice, version, pointer });
const constructed = [
  // pin S1, merge S1, publish T, withdraw S → T v2, withdraw T, republish T, republish S.
  { name: 'full merge and termination', enters: ['merge pending', 'merge recorded', 'pointer accepted', 'pointer hidden by withdrawn target', 'pointer shown again after republish of target', 'pointer dropped on republish'],
    build: () => ({ instructions: [I(5), I(0), I(1), I(5, 0, 1), I(5), I(1), I(2)] }) },
  // merge unpinned S1, pin, merge, restore T, publish T, merge T into itself, then four refused pointers.
  { name: 'refusals and a cancelled merge', enters: ['merge refused unpinned', 'merge pending', 'merge cancelled by restore', 'self merge refused', 'pointer refused unacknowledged', 'pointer refused missing', 'pointer refused foreign', 'pointer refused self'],
    build: () => ({ instructions: [I(0), I(5), I(0), I(7), I(1), I(4), I(5, 0, 1), I(5, 0, 2), I(5, 0, 3), I(5, 0, 4)] }) },
  // pin, merge, publish T, publish T again, withdraw S → T v2.
  { name: 'a later publish keeps the entry', enters: ['merge pending', 'merge recorded', 'later publish keeps entry', 'pointer accepted'],
    build: () => ({ instructions: [I(5), I(0), I(1), I(1), I(5, 0, 1)] }) },
  // pin, merge, publish T (v2 names S1), then a pointer to T v2 at another blyg.
  { name: 'a pointer to another blyg', enters: ['merge recorded', 'pointer refused foreign'],
    build: () => ({ instructions: [I(5), I(0), I(1), I(5, 0, 3)] }) },
  // R2 (unpinned) refused, R1, pin S1, merge S1, publish S, pin S2, merge S2 (replaces S1), merge R3 (replaces R1), publish T.
  // publish S quoting Q (v2), pin S2, merge S2, publish T, merge into a missing item, merge a malformed source.
  { name: 'a quoting source and malformed merges', enters: ['quoting source merged', 'merge pending', 'merge recorded', 'merge into a missing item', 'merge of a malformed source'],
    build: () => ({ instructions: [I(2, 1), I(5, 1), I(0, 0), I(1), I(31), I(32)] }) },
  { name: 'remote and repeated merges', enters: ['remote merge refused unpinned', 'merge pending', 'merge replaced by a later version', 'merge recorded', 'remote merge recorded'],
    build: () => ({ instructions: [I(3, 1), I(3, 0), I(5), I(0), I(2), I(5), I(0, 1), I(3, 2), I(1)] }) },
];

oracleProperty({
  id: 'merge-in',
  owns: ['src/merge.ts', 'src/merge-refs.ts', 'src/model.ts#publish', 'src/model.ts#publishScoped', 'src/model.ts#withdraw', 'src/model.ts#restoreVersion', 'src/api.ts#withdrawItemOperation', 'src/api.ts#mergeItemOperation', 'src/reading-data.ts#readingEntries', 'src/pages.ts#mergedIntoLine', 'src/protocol.ts#buildItemJson', 'src/mentions/send.ts#remoteReferences'],
  law,
  histories: { arbitrary: histories, runs: 8, fixedSeeds: [20261227], states, constructed },
  resolve: resolveInstructions, model: reference, driver, reached, check,
  calibrations: [
    { name: 'merge lands at the top', law: LAWS.working, history: { constructed: 'full merge and termination' }, corrupt: (trace) => trace.map((entry, i) => i === 2 ? { ...entry, value: { ...(entry.value as Snapshot), working: 'source words 0\n\ntarget words\n' } } : entry) },
    { name: 'publish forgets the merge', law: LAWS.targetHistory, history: { constructed: 'full merge and termination' }, corrupt: (trace) => trace.map((entry) => entry.checkpoint === 'merge state' ? { ...entry, value: { ...(entry.value as Snapshot), targetHistory: (entry.value as Snapshot).targetHistory.map((v) => ({ ...v, mergedFrom: [] })) } } : entry) },
    { name: 'restore keeps the merge pending', law: LAWS.pending, history: { constructed: 'refusals and a cancelled merge' }, corrupt: (trace) => trace.map((entry, i) => i === 4 ? { ...entry, value: { ...(entry.value as Snapshot), pending: [1] } } : entry) },
    { name: 'pointer shown under a withdrawn target', law: LAWS.pageLink, history: { constructed: 'full merge and termination' }, corrupt: (trace) => trace.map((entry, i) => i === 5 ? { ...entry, value: { ...(entry.value as Snapshot), pageLink: { to: 'T', version: 2 } } } : entry) },
  ],
});
