/** Consent is browser-bound, codes retain exact exchange bindings, and refresh
 * ancestor reuse revokes the grant. These promises are received through the real
 * mounted consent, token, REST and MCP endpoints.
 *
 * decide(otherBrowser, true) // → rejected, legitimate browser can still approve
 * exchange(code, matchingBindings) // → one-hour access, once
 * refresh(usedAncestor) // → denied, descendants lose access
 *
 * RFC6749 §§4.1.2–4.1.3, RFC7636 §4.6 and RFC8707 §2 establish the bindings;
 * docs/auth-oracles.md supplies 600-second consent and zero-grace replay policy.
 * For every finite action history, the model tracks time, consent/code use and
 * refresh ancestry. Slot names are opaque history handles. The driver records
 * each completed response, never an expected operand. Checks preserve order and
 * completeness. Fixture/cleanup exceptions remain original runner diagnostics.
 * Two pending pages from one Studio sign-in keep separate consent and codes
 * while their browser renews its provider session. The two-tab histories check
 * both approval orders, with the same or different clients. Each new grant is
 * listed until ninety days after its exchange, including when the old provider
 * session already expired. Same-client refresh-family isolation is outside
 * these histories.
 */
import { vi } from 'vitest';
import { env } from 'cloudflare:test';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { withOracleStorage } from './oracle-storage.ts';
import { flow } from './oauth-flow-driver.ts';
type Binding = 'code_verifier' | 'redirect_uri' | 'resource' | 'client_id';
// A refresh names the scope it renews. It keeps offline_access: one that drops
// it is refused (auth-lifecycle-narrowed-refresh), so the renewed scope is the
// grant's own, sorted.
const grantedScope = ['offline_access', 'owner:draft', 'owner:read'];
type Action = { op: 'decide'; browser: 'owner' | 'foreign'; allow: boolean; foreignOrigin?: boolean } | { op: 'advance'; seconds: number } | { op: 'exchange'; mismatch?: Binding | 'unknown-client'; save?: string } | { op: 'refresh'; from: string; save?: string; scope?: string } | { op: 'scope'; token: string } | { op: 'receive'; token: string; resource: 'api' | 'mcp'; afterCodeReplay?: boolean };
type FlowPlan = { name: string; actions: Action[] };
type Plan = FlowPlan | RenewalPlan;
const base = 'https://oauth-oracle.example.test', issuer = base + '/blyg/studio/auth', callback = 'https://client.example.test/callback';
const approve: Action = { op: 'decide', browser: 'owner', allow: true };
const histories: FlowPlan[] = [
  { name: 'binds consent to the browser and consumes approval once', actions: [{ op: 'decide', browser: 'foreign', allow: true }, approve, approve] },
  { name: 'denies without minting a code, and rejects cross-site consent', actions: [{ ...approve, foreignOrigin: true }, { op: 'decide', browser: 'owner', allow: false }] },
  ...(['code_verifier', 'redirect_uri', 'resource', 'client_id'] as const).map(mismatch => ({ name: `rejects mismatched ${mismatch} at code exchange`, actions: [approve, { op: 'exchange', mismatch }] as Action[] })),
  { name: 'rejects an unknown client before exchanging a code', actions: [approve, { op: 'exchange', mismatch: 'unknown-client' }] },
  { name: 'exchanges a code once, rotates refresh credentials, and keeps the selected audience', actions: [approve, { op: 'exchange', save: 'original' }, { op: 'refresh', from: 'original', save: 'next' }, { op: 'refresh', from: 'next', save: 'latest' }, { op: 'receive', token: 'next', resource: 'api' }, { op: 'refresh', from: 'original' }, { op: 'scope', token: 'next' }, { op: 'refresh', from: 'latest', scope: 'owner:publish offline_access' }, { op: 'receive', token: 'next', resource: 'api' }, { op: 'receive', token: 'next', resource: 'mcp' }, { op: 'exchange' }, { op: 'receive', token: 'next', resource: 'api', afterCodeReplay: true }] },
  { name: 'rejects a consent handle at its exact expiry boundary', actions: [{ op: 'advance', seconds: 600 }, approve] },
];
// Independent one-use state, not native provider rows or token verification.
// Refresh ancestry is needed because its later reuse invalidates live descendants.
function model(plan: Plan): Observation[] {
  if (!('actions' in plan)) return renewalModel(plan);
  const trace: Observation[] = [], usedRefresh = new Set<string>();
  let now = 0, consentUsed = false, code = false, codeUsed = false, revoked = false;
  for (const action of plan.actions) switch (action.op) {
    case 'advance': now += action.seconds; break;
    case 'decide':
      if (action.foreignOrigin) trace.push({ checkpoint: 'OAuth consent browser binding', value: { status: 403 } });
      else if (action.browser === 'foreign' || consentUsed || now >= 600) trace.push({ checkpoint: now >= 600 ? 'OAuth consent expiry' : consentUsed ? 'OAuth consent single use' : 'OAuth consent browser binding', value: { status: 400 } });
      else { consentUsed = true; code = action.allow; trace.push({ checkpoint: action.allow ? 'OAuth approval redirect' : 'OAuth denial is not authorization', value: action.allow ? { status: 302, callback, state: 'oracle-state', issuer } : { error: 'access_denied', code: false } }); }
      break;
    case 'exchange': {
      const permitted = code && !codeUsed && !action.mismatch;
      if (permitted) { codeUsed = true; trace.push({ checkpoint: 'OAuth code acceptance', value: { status: 200, lifetime: 3600 } }); }
      else { if (codeUsed && !action.mismatch) revoked = true; trace.push({ checkpoint: action.mismatch === 'unknown-client' ? 'OAuth unknown client authentication' : action.mismatch ? 'OAuth code binding' : 'OAuth code single use', value: action.mismatch === 'unknown-client' ? { status: 401, error: 'invalid_client', access: false, refresh: false } : action.mismatch ? { status: 400, access: false } : { status: 400 } }); }
      break;
    }
    case 'refresh': {
      const replay = usedRefresh.has(action.from), denied = replay || revoked || action.scope === 'owner:publish offline_access';
      if (replay) revoked = true;
      if (!denied) usedRefresh.add(action.from);
      trace.push({ checkpoint: denied ? 'OAuth refresh denial' : 'OAuth refresh rotation', value: denied ? { status: 400 } : { status: 200, rotated: true, scope: grantedScope } }); break;
    }
    case 'scope': trace.push({ checkpoint: 'OAuth refresh cannot escalate scope', value: grantedScope }); break;
    case 'receive': trace.push({ checkpoint: action.afterCodeReplay ? 'OAuth code replay revokes the grant' : 'OAuth grant receiving decision', value: { status: revoked || action.resource !== 'api' ? 401 : 200 } }); break;
  }
  return trace;
}
// Capture only promised action calls. The flow fixture and cleanup stay outside
// these captures, so a failed prerequisite cannot manufacture a semantic kill.
async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  if (!('actions' in plan)) return renewalDriver(plan, observe);
  await withOracleStorage(async () => {
    const fixture = await flow(), tokens = new Map<string, { access_token: string; refresh_token: string; scope?: string }>();
    let boundary: string | undefined;
    const call = async <T>(operation: () => Promise<T>): Promise<T> => { try { return await operation(); } catch (error) { if (boundary) observe(boundary, { error }); throw error; } };
    const f = { ...fixture, request: (...args: Parameters<typeof fixture.request>) => call(() => fixture.request(...args)), decide: (...args: Parameters<typeof fixture.decide>) => call(() => fixture.decide(...args)), token: (...args: Parameters<typeof fixture.token>) => call(() => fixture.token(...args)) };
    let code = '', elapsed = 0, consentUsed = false;
    const started = Date.now(), clock = vi.spyOn(Date, 'now').mockImplementation(() => started + elapsed * 1000);
    async function receive(checkpoint: string, operation: () => Promise<unknown>) { const previous = boundary; boundary = checkpoint; try { observe(checkpoint, await operation()); } finally { boundary = previous; } }
    try { for (const action of plan.actions) switch (action.op) {
      case 'advance': elapsed += action.seconds; break;
      case 'decide': {
        const checkpoint = action.foreignOrigin || action.browser === 'foreign' ? 'OAuth consent browser binding' : elapsed >= 600 ? 'OAuth consent expiry' : consentUsed ? 'OAuth consent single use' : action.allow ? 'OAuth approval redirect' : 'OAuth denial is not authorization';
        await receive(checkpoint, async () => {
          const response = await f.decide(action.browser === 'owner' ? 'browser-a' : 'browser-b', action.allow, action.foreignOrigin ? 'https://attacker.example.test' : f.base);
          if (response.status !== 302) return { status: response.status };
          consentUsed = true; const location = new URL(response.headers.get('location')!); code = location.searchParams.get('code') ?? '';
          return action.allow ? { status: response.status, callback: location.origin + location.pathname, state: location.searchParams.get('state'), issuer: location.searchParams.get('iss') } : { error: location.searchParams.get('error'), code: location.searchParams.has('code') };
        }); break;
      }
      case 'exchange': {
        const replacement = action.mismatch === 'client_id' ? (await flow()).client.client_id : action.mismatch === 'resource' ? f.base + '/blyg/studio/mcp' : action.mismatch === 'redirect_uri' ? 'https://wrong.example.test/callback' : action.mismatch === 'unknown-client' ? 'unknown-client' : 'wrong-input';
        await receive(action.mismatch === 'unknown-client' ? 'OAuth unknown client authentication' : action.mismatch ? 'OAuth code binding' : action.save ? 'OAuth code acceptance' : 'OAuth code single use', async () => {
          const response = await f.token(code, action.mismatch ? { [action.mismatch === 'unknown-client' ? 'client_id' : action.mismatch]: replacement } : {});
          const body = await response.json() as { access_token: string; refresh_token: string; expires_in: number; error: string };
          if (action.save) { tokens.set(action.save, body); return { status: response.status, lifetime: body.expires_in }; }
          return action.mismatch === 'unknown-client' ? { status: response.status, error: body.error, access: body.access_token !== undefined, refresh: body.refresh_token !== undefined } : action.mismatch ? { status: response.status, access: body.access_token !== undefined } : { status: response.status };
        }); break;
      }
      case 'refresh': {
        const previous = tokens.get(action.from)!;
        await receive(action.save ? 'OAuth refresh rotation' : 'OAuth refresh denial', async () => {
          const response = await f.request(f.issuer + '/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', client_id: f.client.client_id, refresh_token: previous.refresh_token, resource: f.base + '/blyg/api', scope: action.scope ?? 'owner:read owner:draft offline_access' }) });
          if (!action.save) return { status: response.status };
          const body = await response.json() as { access_token: string; refresh_token: string; scope: string }; tokens.set(action.save, body);
          return { status: response.status, rotated: body.refresh_token !== previous.refresh_token, scope: body.scope.split(' ').sort() };
        }); break;
      }
      case 'scope': observe('OAuth refresh cannot escalate scope', tokens.get(action.token)!.scope?.split(' ').sort()); break;
      case 'receive': await receive(action.afterCodeReplay ? 'OAuth code replay revokes the grant' : 'OAuth grant receiving decision', async () => ({ status: (await f.request(action.resource === 'api' ? '/blyg/api/settings' : '/blyg/studio/mcp', { method: action.resource === 'api' ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + tokens.get(action.token)!.access_token } })).status })); break;
    } } finally { clock.mockRestore(); }
  });
  observe('history complete', true);
}
const firstLogin = Date.UTC(2026, 10, 1) / 1000;
const day = 86400;
// Both exchanges happen at the sign-in's clock second, and each grant is listed
// until ninety idle days after it (studio#245).
const idleWindow = 90 * day;
const tabs = ['first', 'second'] as const;
const observations = (checkpoint: string, value: unknown): Observation => ({ checkpoint, value });
const renewalHistories = [-1, 1, 29 * day + 1].flatMap(offset => [false, true].flatMap(sharedClient =>
  ['overlap', 'in sequence'].flatMap(schedule =>
    ['first page first', 'second page first'].map(approvalOrder => ({
      name: `${schedule}, ${sharedClient ? 'one client' : 'two clients'}, ${approvalOrder}, sign-in at earlier session end offset ${offset}s`,
      offset, sharedClient, schedule, approvalOrder,
    })),
  ),
));
type RenewalPlan = typeof renewalHistories[number];
const signedInAgain = (plan: RenewalPlan) => firstLogin + 30 * day + plan.offset;
const orderOfApproval = (plan: RenewalPlan) => plan.approvalOrder === 'first page first' ? tabs : [tabs[1], tabs[0]];

// Force both initial reads to see an empty record before either write starts.
function overlapReplacementReads(db: D1Database) {
  let emptyReads = 0;
  let release!: () => void;
  const bothRead = new Promise<void>(resolve => { release = resolve; });
  return new Proxy(db, {
    get(target, property) {
      if (property === 'prepare') return (sql: string) => {
        const statement = target.prepare(sql);
        if (!sql.startsWith('SELECT value FROM oauth_records')) return statement;
        return new Proxy(statement, {
          get(prepared, method) {
            if (method === 'bind') return (key: string, ...values: unknown[]) => {
              const bound = prepared.bind(key, ...values);
              if (!key.startsWith('owner-bridge:')) return bound;
              return new Proxy(bound, {
                get(query, operation) {
                  if (operation === 'first') return async () => {
                    const result = await query.first();
                    if (!result && emptyReads < 2) {
                      if (++emptyReads === 2) release();
                      await bothRead;
                    }
                    return result;
                  };
                  const value = Reflect.get(query, operation);
                  return typeof value === 'function' ? value.bind(query) : value;
                },
              });
            };
            const value = Reflect.get(prepared, method);
            return typeof value === 'function' ? value.bind(prepared) : value;
          },
        });
      };
      const value = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

// Each tab keeps its own consent result, even when both use one client.
function renewalModel(plan: RenewalPlan): Observation[] {
  return [
    observations('renewed Studio sign-in', 302),
    ...tabs.map(tab => observations('approval page', { tab, status: 200, pending: true })),
    ...orderOfApproval(plan).map(tab => observations('approval callback', { tab, status: 302, state: tab, code: true })),
    ...tabs.map(tab => observations('usable new grant', { tab, status: 200, access: 200 })),
    observations('listed grants', [
      { client: 'first', expiresAt: signedInAgain(plan) + idleWindow },
      { client: plan.sharedClient ? 'first' : 'second', expiresAt: signedInAgain(plan) + idleWindow },
    ]),
  ];
}

async function renewalDriver(plan: RenewalPlan, observe: (checkpoint: string, value: unknown) => void) {
  await withOracleStorage(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(firstLogin * 1000);
      const f = await flow({ afterOwnerLogin: () => vi.setSystemTime((firstLogin + 29 * day) * 1000) });
      vi.setSystemTime(signedInAgain(plan) * 1000);
      const login = await f.request('/blyg/studio/login', {
        method: 'POST', headers: { cookie: f.binding, Origin: f.base },
        body: new URLSearchParams({ password: env.OWNER_PASSWORD }),
      });
      observe('renewed Studio sign-in', login.status);
      const jar = new Map<string, string>(f.binding.split('; ').map(entry => [entry.split('=')[0], entry]));
      const acceptCookies = (response: Response) => {
        for (const value of response.headers.getSetCookie()) {
          const entry = value.split(';')[0];
          jar.set(entry.split('=')[0], entry);
        }
      };
      const currentCookies = () => [...jar.values()].join('; ');
      acceptCookies(login);
      const register = async () => {
        const registration = await f.request(f.issuer + '/oauth2/register', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ redirect_uris: [f.redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
        });
        if (registration.status !== 201) throw new Error('Could not register an approval-page client');
        return (await registration.json() as { client_id: string }).client_id;
      };
      const firstClient = await register();
      const secondClient = plan.sharedClient ? firstClient : await register();
      const clientIds = { first: firstClient, second: secondClient };
      const tabBindings = plan.schedule === 'overlap' ? { ...env, DB: overlapReplacementReads(env.DB) } : env;
      const openPage = (tab: typeof tabs[number], cookie: string) => {
        const url = new URL(f.authorize);
        url.searchParams.set('client_id', clientIds[tab]);
        url.searchParams.set('state', tab);
        return f.request(url.href, { headers: { cookie, 'Sec-Fetch-Site': 'none' } }, tabBindings);
      };

      // In the overlapping case both requests leave before either response
      // replaces the browser's earlier provider cookie.
      const snapshot = currentCookies();
      const openInSequence = async () => {
        const first = await openPage('first', snapshot);
        acceptCookies(first);
        return [first, await openPage('second', currentCookies())] as const;
      };
      const [first, second] = plan.schedule === 'overlap'
        ? await Promise.all([openPage('first', snapshot), openPage('second', snapshot)])
        : await openInSequence();
      if (plan.schedule === 'overlap') acceptCookies(first);
      acceptCookies(second);
      const handles = new Map<string, string>();
      for (const [tab, page] of [['first', first], ['second', second]] as const) {
        const handle = (await page.text()).match(/name="handle" value="([^"]+)"/)?.[1];
        observe('approval page', { tab, status: page.status, pending: Boolean(handle) });
        if (handle) handles.set(tab, handle);
      }
      if (handles.size !== tabs.length) return;
      const codes = new Map<string, string>();
      for (const tab of orderOfApproval(plan)) {
        const response = await f.request(f.issuer + '/consent', {
          method: 'POST', headers: { cookie: currentCookies(), Origin: f.base },
          body: new URLSearchParams([['handle', handles.get(tab)!], ['decision', 'allow'], ['scope', 'owner:read'], ['scope', 'owner:draft']]),
        });
        const location = response.headers.get('location');
        const callback = location ? new URL(location) : null;
        const code = callback?.searchParams.get('code');
        observe('approval callback', { tab, status: response.status, state: callback?.searchParams.get('state') ?? null, code: Boolean(code) });
        if (code) codes.set(tab, code);
      }
      if (codes.size !== tabs.length) return;
      for (const tab of tabs) {
        const exchange = await f.token(codes.get(tab)!, { client_id: clientIds[tab] });
        const { access_token } = await exchange.json() as { access_token?: string };
        const access = access_token ? (await f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + access_token } })).status : null;
        observe('usable new grant', { tab, status: exchange.status, access });
      }
      const grants = await f.request('/blyg/api/authorizations', { headers: { cookie: currentCookies() } });
      const listing = await grants.json() as { items: { clientId: string; expiresAt?: number }[] };
      observe('listed grants', listing.items.map(grant => ({
        client: grant.clientId === firstClient ? 'first' : grant.clientId === secondClient ? 'second' : 'unexpected',
        expiresAt: grant.expiresAt ?? null,
      })).sort((left, right) => left.client.localeCompare(right.client)));
    } finally {
      vi.useRealTimers();
    }
  });
  observe('history complete', true);
}

oracleProperty({
  id: 'oauth-flow', owns: ['src/oauth-routes.ts', 'src/oauth.ts#authorizationServer', 'src/oauth.ts#ownerHeaders'],
  law: { statement: 'For every enumerated consent and credential history, only its browser may consume live consent, both pending pages from one Studio sign-in survive provider session renewal, exchanges preserve exact one-use bindings, and refresh-ancestor replay removes grant authority.', authority: 'RFC6749 §§4.1.2–4.1.3; RFC7636 §4.6; RFC8707 §2; docs/auth-oracles.md consent and zero-grace replay policy; Kyle Mathews (KyleAMathews), 2026-12-11, keep both approval tabs usable', limits: 'Original finite action histories and two-tab renewal in one browser sending the same earlier cookie. Local Worker and D1. Same-client refresh-family isolation is outside these histories.' },
  histories: [...histories, ...renewalHistories], label: plan => plan.name, model, driver,
  check: (_plan, trace, expected) => { const observations = trace.filter(entry => entry.checkpoint !== 'history complete'); for (let index = 0; index < observations.length; index++) { const failure = differs(observations[index].checkpoint, 'OAuth consent and credential bindings', observations[index], expected[index]); if (failure) return failure; } return trace.some(entry => entry.checkpoint === 'history complete') ? differs('OAuth flow completion', 'OAuth consent and credential bindings', observations.length, expected.length) ?? pass : pass; },
  calibrations: [
    { name: 'foreign browser receives approval', law: 'OAuth consent and credential bindings', history: { enumerated: 0 }, corrupt: trace => trace.map((entry, index) => index === 0 ? { ...entry, value: { status: 302 } } : entry) },
    {
      name: 'second response invalidates the first approval page',
      law: 'OAuth consent and credential bindings',
      history: { enumerated: histories.length },
      corrupt: trace => trace.map(entry => entry.checkpoint === 'approval callback' && (entry.value as { tab: string }).tab === 'first'
        ? { ...entry, value: { tab: 'first', status: 400, state: null, code: false } } : entry),
    },
  ],
});
