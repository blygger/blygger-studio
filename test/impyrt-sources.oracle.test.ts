/** The sources an impyrt scope names are recorded by the server alone, at the version
 * they had when first named, and published as that scope's disclosure.
 * The REST saving boundary owns create and update; publish reads what they recorded.
 *
 * POST  /blyg/api/items({contentMd: '[TK]impyrt m ![[A]] ![[X]]=…[/TK]'}) // → 201, A recorded at v1, unresolvedSources [X]
 * PATCH /blyg/api/items/id({contentMd: '… ![[A]] ![[R]]=…'})             // → 200, A still v1 after A moved to v2; R resolves now
 * POST  /blyg/api/items/id/publish                                      // → generated[] names A v1 and R; one `source` mention, to R's origin
 *
 * Decision #125 lets text generated elsewhere name what it drew on. Venkat Rao
 * (GitHub vgururao) adopted six laws for it on 2026-12-22 (studio#211); this
 * oracle holds laws 2 to 6, the grammar oracle law 1.
 *
 * Law "server records named sources": for every history of saves by the owner or
 * by an agent without private access, each save records for an impyrt scope exactly
 * the names that resolve by §10.2's order (to a restricted caller a hidden item is not
 * ours, so an id it shares with an imported item names that): a name the scope already recorded keeps
 * its version (law 3), a new one resolves at its current version, a removed one is
 * dropped. An own private item resolves for the owner and marks the record and the
 * item private (law 4); for an agent it is a name that resolves to nothing, as a
 * missing id is (law 5): the save succeeds and `unresolvedSources` names it, the
 * same form for both. A page is recorded as named. Publishing discloses exactly the
 * recorded sources and sends one `source` mention per remote source, none for own
 * items or pages (law 6); a private-marked item does not publish publicly.
 *
 * How the oracle knows: the model walks the plan, with each fixture's version
 * as the plan moves it; it never reads a response. The driver maps ids back to
 * fixture letters and observes statuses, the scope's recorded sources from the
 * item resource, `unresolvedSources`, the public `generated[]`, and the mention
 * rows queued for the published version. Each text holds a hand-written scope whose
 * generation record the driver seeds after the first save (as /generate would), then
 * one or two impyrt scopes, and may end half-typed. Limits: an agent cannot open a
 * private-marked draft at all, so it never saves one; the client cannot offer
 * provenance at all (client-provenance oracle).
 */
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { env, SELF } from 'cloudflare:test';
import { createSubscription } from '../src/importer/store.ts';
import { BASE, STUDIO, testRevisionBody } from './helpers.ts';
import { withOracleStorage } from './oracle-storage.ts';

/** Q is an own private item whose id is also an imported item's: hidden, it is not ours to a restricted caller. */
type Fixture = 'A' | 'R' | 'P' | 'Q' | 'X' | 'U';
type Caller = 'owner' | 'agent';
/** A save writes a hand scope, then an impyrt scope naming `save`, then a second naming `also`; `broken` leaves a scope half-typed. */
type Step = { save: Fixture[]; also?: Fixture[]; broken?: true; by: Caller } | { bump: true } | { publish: true };
type History = { name: string; model: string | null; steps: Step[] };

const REMOTE_ORIGIN = 'https://them.example/';
const IDS = { R: '0000000000000000000000000r', X: '7zzzzzzzzzzzzzzzzzzzzzzzzz' } as const;
const PAGE = 'https://example.net/page?q=1';

const histories: History[] = [
  { name: 'versions fixed when first named, warnings for missing, pages as named, publish discloses and mentions remote',
    model: 'model-x',
    steps: [{ save: ['A', 'R', 'U', 'X'], by: 'owner' }, { bump: true }, { save: ['R', 'A', 'U', 'X'], also: ['X', 'A'], by: 'owner' }, { save: ['A'], also: ['X'], broken: true, by: 'owner' }, { save: ['A'], by: 'owner' }, { save: ['A', 'R'], also: ['R'], by: 'owner' }, { publish: true }] },
  { name: 'an agent names a source; a private item is a name that resolves to nothing, worded as a missing one',
    model: null,
    steps: [{ save: ['P', 'X'], by: 'agent' }, { save: ['X', 'A', 'P', 'Q'], by: 'agent' }, { bump: true }, { save: ['A', 'U'], by: 'agent' }, { publish: true }] },
  { name: 'the owner names a private item: recorded, marked private, and refused a public publish',
    model: 'model-y',
    steps: [{ save: ['A'], by: 'owner' }, { save: ['P', 'A'], by: 'owner' }, { publish: true }] },
  { name: 'a scope that names nothing records nothing and publishes as before',
    model: 'model-z',
    steps: [{ save: [], by: 'owner' }, { bump: true }, { save: [], by: 'agent' }, { publish: true }] },
];

type Recorded = { name: Fixture; version: number | null; remote: boolean }[];
type Saved = { recorded: Recorded | null; model: string | null; private: boolean };
// The plan alone: which fixture is at which version, what each scope holds, who sees private.
function model(history: History) {
  const versions = { A: 1, R: 1 };
  let held: Recorded = [], tainted = false, saves = 0;
  let last: { first: Saved; second: Saved | null } = { first: { recorded: null, model: null, private: false }, second: null };
  const out: unknown[] = [];
  for (const step of history.steps) {
    if ('bump' in step) { versions.A = 2; versions.R = 2; continue; }
    if ('publish' in step) {
      out.push(tainted
        ? { checkpoint: 'publish', value: { refused: true } }
        : { checkpoint: 'publish', value: { refused: false, generated: [last.first, ...(last.second ? [last.second] : [])].map((s) => ({ names: s.recorded ?? [], model: history.model })), mentions: new Set(held.filter((s) => s.remote).map((s) => s.name)).size } });
      continue;
    }
    // The hand scope's generation record is seeded after the first save and kept by every later one.
    const generated = saves++ > 0;
    // Half-typed grammar: the records stand as they were, and nothing is reported.
    if (step.broken) {
      out.push({ checkpoint: 'save', value: { status: 200, generated, ...last, unresolved: [] } });
      continue;
    }
    const unresolved: Fixture[] = [], now: Recorded = [];
    const scope = (names: Fixture[]): Saved => {
      const recorded: Recorded = [];
      let derived = false;
      for (const name of new Set(names)) {
        const kept = held.find((s) => s.name === name);
        const found = kept ?? (name === 'A' || name === 'R' ? { name, version: versions[name], remote: name === 'R' }
          : name === 'U' ? { name, version: null, remote: false }
          : (name === 'P' || name === 'Q') && step.by === 'owner' ? { name, version: 1, remote: false }
          : name === 'Q' ? { name, version: 1, remote: true } : null);
        if (!found) { if (!unresolved.includes(name)) unresolved.push(name); continue; }
        recorded.push(found);
        if ((name === 'P' || name === 'Q') && step.by === 'owner') derived = true;
      }
      now.push(...recorded);
      if (derived) tainted = true;
      return { recorded: recorded.length ? recorded : null, model: recorded.length ? history.model : null, private: derived };
    };
    const first = scope(step.save), second = step.also ? scope(step.also) : null;
    held = now;
    last = { first, second };
    out.push({ checkpoint: 'save', value: { status: 200, generated, first, second, unresolved } });
  }
  return out;
}

async function driver(history: History, observe: (checkpoint: string, value: unknown) => void) {
  await withOracleStorage(async () => {
    const ip = '2001:db8:b211:1::1';
    const login = await SELF.fetch(BASE + STUDIO + '/login', { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': ip }, body: new URLSearchParams({ password: 'test-password' }) });
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    if (!cookie) throw new Error('impyrt-sources fixture login supplied no owner cookie');
    const send = async (auth: Record<string, string>, path: string, method = 'GET', body?: unknown) => {
      body = await testRevisionBody(method, '/blyg/api' + path, body);
      return SELF.fetch(BASE + '/blyg/api' + path, { method, headers: { ...auth, 'cf-connecting-ip': ip, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    };
    const owner = (path: string, method?: string, body?: unknown) => send({ cookie }, path, method, body);
    const mint = await owner('/authorizations', 'POST', { name: 'impyrt oracle', scope: ['owner:read', 'owner:draft', 'owner:publish'], resource: 'api' });
    const { accessToken } = await mint.json() as { accessToken: string };
    const agent = (path: string, method?: string, body?: unknown) => send({ Authorization: 'Bearer ' + accessToken }, path, method, body);
    await owner('/settings', 'PATCH', { siteUrl: BASE + '/blyg/' });

    // Fixtures: A an own public item, P an own private item, R a remote snapshot.
    const draft = async (contentMd: string) => (await (await owner('/items', 'POST', { contentMd })).json() as { id: string }).id;
    const A = await draft('An own public source.');
    await owner(`/items/${A}/publish`, 'POST', {});
    const P = await draft('An own private source.');
    await owner(`/items/${P}/publish`, 'POST', { visibility: 'private' });
    const Q = await draft('An own private item, its id also imported.');
    await owner(`/items/${Q}/publish`, 'POST', { visibility: 'private' });
    const sub = await createSubscription(env.DB, { kind: 'blyg', origin: REMOTE_ORIGIN, feedUrl: `${REMOTE_ORIGIN}feed.xml`, title: 'Them' });
    await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0) VALUES (?, ?, 'fragment', 'current', 1, '2026-10-01T00:00:00Z', 'x', '<p>Their words.</p>', 0)").bind(sub.id, IDS.R).run();
    await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0) VALUES (?, ?, 'fragment', 'current', 1, '2026-10-01T00:00:00Z', 'q', '<p>Their words under our id.</p>', 0)").bind(sub.id, Q).run();
    const ids: Record<Fixture, string> = { A, P, Q, R: IDS.R, X: IDS.X, U: PAGE };
    const letter = (name: string) => (Object.keys(ids) as Fixture[]).find((k) => ids[k] === name) ?? `unknown:${name}`;
    const ref = (f: Fixture) => f === 'U' ? `[a page](${PAGE})` : `![[${ids[f]}]]`;
    const impyrt = (names: Fixture[], words: string) => `[TK]${['impyrt', ...(history.model ? [history.model] : []), ...names.map(ref)].join(' ')}=${words}[/TK]`;
    const text = (step: { save: Fixture[]; also?: Fixture[]; broken?: true }) => [
      'Before.', '[TK]note[=]Hand words, generated.[/TK]', impyrt(step.save, 'Pasted words drawn from them.'),
      ...(step.also ? [impyrt(step.also, 'More pasted words.')] : []), ...(step.broken ? ['[TK]half'] : []),
    ].join('\n\n');
    const GENERATION = { sources: [], model: 'studio-model', at: '2026-12-01T00:00:00Z' };
    type Source = { id?: string; url?: string; version?: number; origin?: string };
    const named = (sources: Source[]) => sources.map((s) => ({ name: letter(s.id ?? s.url ?? ''), version: s.version ?? null, remote: !!s.origin }));

    let item: string | null = null;
    for (const step of history.steps) {
      if ('bump' in step) {
        await owner(`/items/${A}`, 'PATCH', { contentMd: 'An own public source, revised.' });
        await owner(`/items/${A}/publish`, 'POST', {});
        await env.DB.prepare('UPDATE imported_items SET version = 2 WHERE remote_id = ?').bind(IDS.R).run();
        continue;
      }
      if ('publish' in step) {
        const response = await owner(`/items/${item}/publish`, 'POST', {});
        if (response.status !== 200) { observe('publish', { refused: response.status >= 400 }); continue; }
        const document = await (await SELF.fetch(`${BASE}/blyg/items/${item}.json`)).json() as { version: number; generated?: { sources: Source[]; model?: string }[] };
        // generated[0] is the hand scope's seeded record; the impyrt scopes follow.
        const scopes = (document.generated ?? []).slice(1);
        const mentions = (await env.DB.prepare('SELECT COUNT(*) AS n FROM mentions_out WHERE item_id = ? AND version = ?').bind(item, document.version).first<{ n: number }>())!.n;
        observe('publish', { refused: false, generated: scopes.map((s) => ({ names: named(s.sources), model: s.model ?? null })), mentions });
        continue;
      }
      const call = step.by === 'owner' ? owner : agent;
      const response = item === null ? await call('/items', 'POST', { contentMd: text(step) }) : await call(`/items/${item}`, 'PATCH', { contentMd: text(step) });
      const body = await response.json() as { id: string; provenance?: ({ sources: Source[]; model?: string; private?: boolean } | null)[]; unresolvedSources?: string[] };
      const saved = (n: number) => {
        const record = body.provenance?.[n] ?? null;
        return { recorded: record && record.sources.length ? named(record.sources) : null, model: record?.model ?? null, private: record?.private === true };
      };
      observe('save', {
        status: response.status === 201 ? 200 : response.status,
        generated: body.provenance?.[0]?.model === GENERATION.model,
        first: saved(1),
        second: 'also' in step && step.also ? saved(2) : null,
        unresolved: (body.unresolvedSources ?? []).map(letter),
      });
      if (item === null) {
        item = body.id;
        // As if /generate had written the hand scope: a record by position, beside what the save recorded.
        const row = await env.DB.prepare('SELECT tk_provenance_json FROM items WHERE id = ?').bind(item).first<{ tk_provenance_json: string | null }>();
        const positions = JSON.parse(row?.tk_provenance_json ?? '[]') as unknown[];
        await env.DB.prepare('UPDATE items SET tk_provenance_json = ?, tk_records_json = NULL WHERE id = ?').bind(JSON.stringify([GENERATION, ...positions.slice(1)]), item).run();
      }
    }
  });
  observe('completed', true);
}

oracleProperty({
  id: 'impyrt-sources',
  owns: ['src/impyrt-sources.ts', 'src/tk-records.ts#impyrtSourcesHeld', 'src/tk-records.ts#withImported'],
  law: {
    statement: 'For every history of saves by the owner or by an agent without private access, each save records for an impyrt scope exactly the names that resolve by §10.2\'s order, a recorded name keeping its version, a new one resolving at its current version and a removed one dropped; an own private item resolves for the owner and marks the record and item private, and for an agent is unresolved like a missing id; unresolved names are listed and the save succeeds; publishing discloses exactly the recorded sources and sends one source mention per remote source.',
    authority: 'Decision #125 (blygger-spec docs/v0.4-plan.md §33.4); Decision by Venkat Rao (GitHub vgururao), 2026-12-22: laws 1–6 of studio#211 adopted.',
    limits: 'At most two impyrt scopes per text, after one seeded generated scope; four enumerated REST histories; an agent never saves a private-marked draft (it cannot open one); client-offered provenance is the client-provenance oracle\'s.',
  },
  histories, label: (history) => history.name, model, driver,
  check: (_history, trace, expected) => {
    const actual = trace.filter((entry) => entry.checkpoint !== 'completed');
    for (let index = 0; index < Math.max(actual.length, expected.length); index++) {
      const want = expected[index] as { checkpoint: string; value: unknown } | undefined;
      const mismatch = differs(want?.checkpoint ?? 'unexpected observation', 'server records named sources', actual[index] && { checkpoint: actual[index].checkpoint, value: actual[index].value }, want);
      if (mismatch) return mismatch;
    }
    return trace.some((entry) => entry.checkpoint === 'completed') ? pass : differs('completed', 'server records named sources', false, true) ?? pass;
  },
  calibrations: [
    { name: 'a recorded version moves with its source', law: 'server records named sources', history: { enumerated: 0 },
      corrupt: (trace) => trace.map((entry, n) => entry.checkpoint === 'save' && n === 1 ? { ...entry, value: { ...(entry.value as { first: object }), first: { ...(entry.value as { first: object }).first, recorded: [{ name: 'R', version: 2, remote: true }, { name: 'A', version: 2, remote: false }, { name: 'U', version: null, remote: false }] } } } : entry) },
    { name: 'a hidden private item is told apart from a missing one', law: 'server records named sources', history: { enumerated: 1 },
      corrupt: (trace) => trace.map((entry, n) => entry.checkpoint === 'save' && n === 0 ? { ...entry, value: { ...(entry.value as object), unresolved: ['X'] } } : entry) },
  ],
});
