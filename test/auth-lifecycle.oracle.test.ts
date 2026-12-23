/**
 * Native token lifetime, root authority and owner-session trust are independent.
 * The real mounted receiving paths enforce each boundary at its completed HTTP
 * response, while native storage and credential verification locate exact edges.
 *
 * ```ts
 * POST /oauth2/revoke(accessJwt) // → unsupported_token_type; JWT still usable
 * POST /oauth2/revoke(refresh) // → refresh denied; JWT usable until attempted reuse
 * GET /api/settings // → denied at access expiry, after root-secret cutover, or once its client is disabled
 * POST /oauth2/token(refresh) // → renewed at any grant age; refused 90 days after its token was issued
 * POST /oauth2/token(refresh, scope: 'owner:read') // → invalid_scope: a refresh keeps offline_access; its token still renews
 * POST /oauth2/token(refresh, client_secret: 'wrong', scope: 'owner:read') // → invalid_client; its token still renews
 * POST /studio/login // → no cookie with missing root configuration
 * GET /api/authorizations // → each grant listed until 90 days after it was last issued
 * ```
 * Revoking a refresh credential is not revoking its signed access token. Attempted
 * refresh reuse invokes Blygger's stronger grant-family policy. RFC7009 §2.1 allows
 * token-type revocation limits; RFC7519 §4.1.4 gives exclusive access expiry.
 * OIDC authentication age remains independent of recreated wrapper sessions.
 *
 * For every retained lifecycle history, approved lifetime and root/consent/PKCE
 * constraints decide the next receiving response without extending authority.
 * Separate properties model independent boundaries using semantic inputs rather
 * than named test callbacks. Models never inspect production outputs. Drivers
 * record response facts, with opaque credentials represented only by presence.
 * Expected verifier/batch rejection is recorded at its promised operation; fixture
 * setup, JSON parsing and cleanup errors remain original runner diagnostics.
 *
 * All original finite cases and table rows remain. Storage expiry is a scheduling
 * locator, not an independent configured-duration proof; issuance checks one hour
 * and the offline chains check the ninety-day idle window. An offline grant has
 * no absolute deadline, and it outlives the owner's 30-day native session: a
 * refresh after that session ends issues an access token with no session id.
 * No full OIDC profile or every concurrent refresh schedule is claimed. Renewed
 * password sessions are exercised around the earlier native session's end, with
 * and without its provider cookie, over the public Worker routes.
 */
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { vi } from 'vitest';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { makeApp } from '../src/index.ts';
import { authorizationServer } from '../src/oauth.ts';
import { clientCredentials, flow, type ClientAuth } from './oauth-flow-driver.ts';
import { withOracleStorage } from './oracle-storage.ts';
import legacyGrantMigration from '../migrations/0075_oauth_grant_idle.sql?raw';
import type { Env } from '../src/types.ts';
type Observe = (checkpoint: string, value: unknown) => void;
const fact = (checkpoint: string, value: unknown): Observation => ({ checkpoint, value });
// Judge only observations that actually arrived. A fixture or cleanup exception
// leaves a matching prefix to the framework's driver-error classifier. A normal
// return publishes completion, which makes omitted contractual results a failure.
const compare = <TPlan>(_plan: TPlan, trace: readonly Observation[], expected: Observation[]) => {
  for (let index = 0; index < trace.length; index++) {
    const entry = trace[index];
    const result = entry.checkpoint === 'lifecycle complete'
      ? differs('native lifecycle completion', 'native lifecycle authority', { index, value: entry.value }, { index: expected.length, value: true })
      : differs(entry.checkpoint, 'native lifecycle authority', entry, expected[index]);
    if (result) return result;
  }
  return pass;
};
async function withLifecycleStorage(observe: Observe, operation: () => Promise<void>) {
  await withOracleStorage(operation);
  observe('lifecycle complete', true);
}
const authority = 'Existing auth-lifecycle receiving laws; docs/auth-oracles.md; RFC7009 §2.1; RFC7519 §4.1.4; OIDC AuthRequest';
const limits = 'Original bounded public Worker/native fixture histories and controlled Date; no full OIDC profile or all concurrent refresh schedules.';
async function issue(observe: Observe, clientAuth?: ClientAuth) {
  const f = await flow({ clientAuth }), approval = await f.decide('browser-a', true);
  const code = new URL(approval.headers.get('location')!).searchParams.get('code')!;
  const response = await f.token(code); observe('OAuth issuance', response.status);
  const tokens = await response.json() as { access_token: string; refresh_token: string; expires_in: number };
  return { ...f, code, tokens, clientAuth };
}
type Issued = Awaited<ReturnType<typeof issue>>;
const refresh = (f: Issued) => f.request(f.issuer + '/oauth2/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', client_id: f.client.client_id, refresh_token: f.tokens.refresh_token, resource: f.base + '/blyg/api' }) });
const access = (f: Issued) => f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + f.tokens.access_token } });
async function withEnv(url: string, currentEnv: Env, init: RequestInit = {}) {
  const ctx = createExecutionContext(), headers = new Headers(init.headers); headers.set('cf-connecting-ip', '198.51.100.230');
  const response = await makeApp('/blyg').fetch(new Request(url, { ...init, headers }), currentEnv, ctx);
  await waitOnExecutionContext(ctx); return response;
}
const corruptStatus = (checkpoint: string) => (trace: readonly Observation[]) => trace.map(entry => entry.checkpoint === checkpoint ? { ...entry, value: 299 } : entry);

type CredentialAction = { op: 'revoke'; token: 'access' | 'refresh' } | { op: 'access' } | { op: 'refresh' };
const revocationPlans: { name: string; actions: CredentialAction[] }[] = [{ name: 'reports unsupported JWT revocation and separates refresh revocation from access validity', actions: [{ op: 'revoke', token: 'access' }, { op: 'access' }, { op: 'revoke', token: 'refresh' }, { op: 'access' }, { op: 'refresh' }, { op: 'access' }] }];
// Refresh availability and grant-family validity are distinct state. The access
// between revoke and reuse distinguishes them; merging them loses that promise.
function revocationModel(plan: typeof revocationPlans[number]) {
  let refreshLive = true, familyLive = true;
  return [fact('OAuth issuance', 200), ...plan.actions.flatMap(action => {
    if (action.op === 'revoke') {
      if (action.token === 'access') return [fact('native revocation', { status: 400, error: 'unsupported_token_type' })];
      refreshLive = false; return [fact('native revocation', { status: 200 })];
    }
    if (action.op === 'access') return [fact('delegated resource', familyLive ? 200 : 401)];
    if (!refreshLive) { familyLive = false; return [fact('native refresh', 400)]; }
    return [fact('native refresh', 200)];
  })];
}
oracleProperty({
  id: 'auth-lifecycle', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained revocation history, native access-JWT revocation reports its unsupported type, refresh revocation leaves signed access usable, and attempted refresh reuse revokes grant-family access.', authority, limits },
  histories: revocationPlans, label: plan => plan.name, model: revocationModel,
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const f = await issue(observe);
    for (const action of plan.actions) {
      if (action.op === 'access') { observe('delegated resource', (await access(f)).status); continue; }
      if (action.op === 'refresh') { observe('native refresh', (await refresh(f)).status); continue; }
      const response = await f.request(f.issuer + '/oauth2/revoke', { method: 'POST', body: new URLSearchParams({ client_id: f.client.client_id, token: action.token === 'access' ? f.tokens.access_token : f.tokens.refresh_token, token_type_hint: action.token + '_token' }) });
      observe('native revocation', { status: response.status, ...(action.token === 'access' ? { error: (await response.json() as { error?: string }).error } : {}) });
    }
  }), check: compare,
  calibrations: [{ name: 'refresh reuse leaves access live', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'delegated resource' && entry.value === 401 ? { ...entry, value: 200 } : entry) }],
});
const admissionPlans = [{ name: 'keeps authenticated server API issuance separate from an exhausted public DCR budget', initialRegistrations: 1, additionalRegistrations: 5, ownerRequests: [true, false] }];
oracleProperty({
  id: 'auth-lifecycle-admission', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained exhausted public-registration history, authenticated owner manual issuance remains usable while unauthenticated issuance is denied.', authority, limits },
  histories: admissionPlans, label: plan => plan.name,
  model: plan => [...Array.from({ length: plan.additionalRegistrations }, (_, index) => fact('public registration', plan.initialRegistrations + index < 5 ? 201 : 429)), ...plan.ownerRequests.map(owner => fact('manual issuance', { status: owner ? 200 : 401, ...(owner ? { tokenProperty: true } : {}) }))],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const f = await flow();
    for (let index = 0; index < plan.additionalRegistrations; index++) observe('public registration', (await f.request(f.issuer + '/oauth2/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: [f.redirect], token_endpoint_auth_method: 'none' }) })).status);
    for (const owner of plan.ownerRequests) {
      const response = await f.request('/blyg/api/authorizations', { method: 'POST', headers: { ...(owner ? { cookie: f.owner } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(owner ? { name: 'authenticated API bypass', scope: ['owner:read'], resource: 'api' } : {}) });
      observe('manual issuance', { status: response.status, ...(owner ? { tokenProperty: Object.prototype.hasOwnProperty.call(await response.json(), 'accessToken') } : {}) });
    }
  }), check: compare,
  calibrations: [{ name: 'public limiter blocks owner issuance', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'manual issuance' ? { ...entry, value: { status: 429 } } : entry) }],
});
const consentPlans = [{ name: 'rejects hostile native consent origins and false wrapper owner credentials', origins: ['https://attacker.example.test', 'http://localhost:3000'], forgedScope: 'owner:manage' }];
oracleProperty({
  id: 'auth-lifecycle-consent', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained consent history, hostile origins, false native or wrapper owner credentials and modified signed scopes cannot authorize owner consent.', authority, limits },
  histories: consentPlans, label: plan => plan.name,
  model: plan => [fact('native authorization', 302), ...plan.origins.map(() => fact('hostile native consent', 403)), fact('false native credential', 401), fact('modified signed consent', 400), fact('false wrapper authorization', 302), fact('false wrapper consent', 401)],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const f = await flow(), server = await authorizationServer(f.issuer, env);
    const authorization = await server.handler(new Request(f.authorize, { headers: { cookie: f.binding } })); observe('native authorization', authorization.status);
    const query = new URL(authorization.headers.get('location')!, f.base).search.slice(1);
    for (const origin of plan.origins) observe('hostile native consent', (await server.handler(new Request(f.issuer + '/oauth2/consent', { method: 'POST', headers: { cookie: f.binding, Origin: origin, 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.231' }, body: JSON.stringify({ accept: true, oauth_query: query }) }))).status);
    observe('false native credential', (await server.handler(new Request(f.issuer + '/oauth2/consent', { method: 'POST', headers: { cookie: 'better-auth.session_token=bogus', Origin: f.base, 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.232' }, body: JSON.stringify({ accept: true, oauth_query: query }) }))).status);
    const tampered = new URLSearchParams(query); tampered.set('scope', plan.forgedScope);
    observe('modified signed consent', (await server.handler(new Request(f.issuer + '/oauth2/consent', { method: 'POST', headers: { cookie: f.binding, Origin: f.base, 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.234' }, body: JSON.stringify({ accept: true, oauth_query: tampered.toString() }) }))).status);
    observe('false wrapper authorization', (await f.request(f.authorize, { headers: { cookie: 'blyg_session=bogus' } })).status);
    observe('false wrapper consent', (await f.request(f.issuer + '/consent', { method: 'POST', headers: { cookie: 'blyg_session=bogus' }, body: new URLSearchParams({ handle: f.handle, decision: 'allow' }) })).status);
  }), check: compare,
  calibrations: [{ name: 'forged consent scope accepted', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: corruptStatus('modified signed consent') }],
});
const cutovers = [{ name: 'rejects a pending code and old access token after cookie-secret cutover', secretSuffix: '-lifecycle-rotation' }];
oracleProperty({
  id: 'auth-lifecycle-cutover', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained root-secret cutover, pending authorization codes and earlier access credentials lose receiving authority.', authority, limits },
  histories: cutovers, label: plan => plan.name, model: () => [fact('OAuth issuance', 200), fact('cutover exchange', { status: 400, error: 'invalid_grant' }), fact('cutover access', 401)],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const f = await issue(observe), pending = await flow(), approval = await pending.decide('browser-a', true);
    const code = new URL(approval.headers.get('location')!).searchParams.get('code')!, rotated = { ...env, COOKIE_SECRET: env.COOKIE_SECRET + plan.secretSuffix };
    const exchange = await withEnv(pending.issuer + '/oauth2/token', rotated, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: pending.client.client_id, redirect_uri: pending.redirect, resource: pending.base + '/blyg/api', code_verifier: pending.verifier }) });
    // RFC6749 §5.2: a grant issued under the old root secret is invalid_grant.
    observe('cutover exchange', { status: exchange.status, error: (await exchange.json() as { error?: string }).error ?? null });
    observe('cutover access', (await withEnv(f.base + '/blyg/api/settings', rotated, { headers: { Authorization: 'Bearer ' + f.tokens.access_token } })).status);
  }), check: compare,
  calibrations: [{ name: 'old access survives secret cutover', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: corruptStatus('cutover access') }],
});
const accessDeadlines = [{ name: 'expires issued OAuth access at the exact one-hour JWT deadline', offsetsMs: [-1, 0] }];
oracleProperty({
  id: 'auth-lifecycle-access-expiry', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained access-deadline history, issuance advertises one hour and receiving access is usable just before its JWT deadline and denied at the deadline.', authority, limits },
  histories: accessDeadlines, label: plan => plan.name,
  model: plan => [fact('OAuth issuance', 200), fact('access lifetime', 3600), ...plan.offsetsMs.map(offset => fact('access deadline', offset < 0 ? 200 : 401))],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const f = await issue(observe), claims = JSON.parse(atob(f.tokens.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp: number };
    observe('access lifetime', f.tokens.expires_in); vi.useFakeTimers({ toFake: ['Date'] });
    try { for (const offset of plan.offsetsMs) { vi.setSystemTime(claims.exp * 1000 + offset); observe('access deadline', (await access(f)).status); } }
    finally { vi.useRealTimers(); }
  }), check: compare,
  calibrations: [{ name: 'access deadline is inclusive', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'access deadline' && entry.value === 401 ? { ...entry, value: 200 } : entry) }],
});
// Studio has no route that disables a client; an operator does it in the
// database, so the history does too, as the column the authorize route reads.
const disabledClients = [{ name: 'refuses a live access token once its client is disabled', clientAuth: undefined }, { name: 'refuses a confidential client\'s live access token once it is disabled', clientAuth: 'client_secret_post' as const }];
oracleProperty({
  id: 'auth-lifecycle-disabled-client', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: {
    statement: 'For every live access token, Studio\'s API accepts it while its client is enabled and refuses it once its client has been disabled, before the token\'s hour ends.',
    authority: 'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: a disabled client\'s token stops working at Studio\'s API straight away (PR #250 review); ' + authority,
    limits: 'Two enumerated histories, a public and a client_secret_post client, each disabled by a direct database edit, the only way Studio has; a deleted client and re-enabling are not exercised.',
  },
  histories: disabledClients, label: plan => plan.name,
  model: () => [fact('OAuth issuance', 200), fact('enabled client access', 200), fact('disabled client access', 401)],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const f = await issue(observe, plan.clientAuth);
    observe('enabled client access', (await access(f)).status);
    await env.DB.prepare('UPDATE oauthClient SET disabled = 1 WHERE clientId = ?').bind(f.client.client_id).run();
    observe('disabled client access', (await access(f)).status);
  }), check: compare,
  calibrations: [{ name: 'a disabled client keeps access', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'disabled client access' ? { ...entry, value: 200 } : entry) }],
});
const refreshDeadlines = [{ name: 'rejects refresh at the exact native refresh-token deadline', offsetMs: 0 }];
oracleProperty({
  id: 'auth-lifecycle-refresh-expiry', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained native refresh-deadline history, a stored refresh expiry is present, finite and future, and refresh is denied exactly at expiry.', authority, limits },
  histories: refreshDeadlines, label: plan => plan.name,
  model: () => [fact('OAuth issuance', 200), fact('native refresh deadline', { rowPresent: true, finite: true, future: true }), fact('expired native refresh', 400)],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const f = await issue(observe), row = await env.DB.prepare('SELECT expiresAt FROM oauthRefreshToken WHERE clientId=?').bind(f.client.client_id).first<{ expiresAt: string | number }>();
    const expiry = row ? new Date(row.expiresAt).getTime() : NaN;
    observe('native refresh deadline', { rowPresent: row !== null, finite: Number.isFinite(expiry), future: expiry > Date.now() });
    vi.useFakeTimers({ toFake: ['Date'] });
    try { vi.setSystemTime(expiry + plan.offsetMs); observe('expired native refresh', (await refresh(f)).status); } finally { vi.useRealTimers(); }
  }), check: compare,
  calibrations: [{ name: 'native expiry accepts refresh', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: corruptStatus('expired native refresh') }],
});
const origins = [{ name: 'retains the mounted request host as issuer rather than taking forwarded host', origins: ['https://installation-a.example.test', 'https://installation-b.example.test'], mount: '/blyg' }];
oracleProperty({
  id: 'auth-lifecycle-issuer', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained request-host history, discovery identifies the mounted request host and ignores forged forwarded host/protocol headers.', authority, limits },
  histories: origins, label: plan => plan.name, model: plan => plan.origins.map(origin => fact('request host issuer', origin + plan.mount + '/studio/auth')),
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => { for (const origin of plan.origins) { const response = await withEnv(origin + plan.mount + '/studio/auth/.well-known/openid-configuration', env, { headers: { 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'http' } }); observe('request host issuer', (await response.json() as { issuer?: string }).issuer); } }), check: compare,
  calibrations: [{ name: 'issuer trusts forwarded host', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'request host issuer' ? { ...entry, value: 'http://attacker.example/blyg/studio/auth' } : entry) }],
});
const schemas = [{ name: 'has the native deployed schema and rolls back a failed D1 batch', tables: ['user', 'session', 'account', 'verification', 'jwks', 'oauthClient', 'oauthResource', 'oauthClientResource', 'oauthRefreshToken', 'oauthAccessToken', 'oauthConsent', 'oauthClientAssertion', 'rateLimit', 'oauth_records', 'oauth_state', 'oauth_authorizations', 'oauth_revocations'], duplicate: 'one' }];
oracleProperty({
  id: 'auth-lifecycle-schema', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained native schema history, each declared table has columns and a duplicate-key D1 batch rejects atomically without retaining its new table.', authority, limits },
  histories: schemas, label: plan => plan.name,
  model: plan => [...plan.tables.map(table => fact('native schema', { table, hasColumns: true })), fact('native batch rollback', { rejected: true, table: null })],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    for (const table of plan.tables) { const columns = await env.DB.prepare(`PRAGMA table_info("${table}")`).all(); observe('native schema', { table, hasColumns: columns.results.length > 0 }); }
    let rejected = false;
    try { await env.DB.batch([env.DB.prepare('CREATE TABLE auth_failed_migration_probe (id TEXT PRIMARY KEY)'), env.DB.prepare('INSERT INTO auth_failed_migration_probe VALUES (?)').bind(plan.duplicate), env.DB.prepare('INSERT INTO auth_failed_migration_probe VALUES (?)').bind(plan.duplicate)]); } catch { rejected = true; }
    observe('native batch rollback', { rejected, table: await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='auth_failed_migration_probe'").first() });
  }), check: compare,
  calibrations: [{ name: 'failed migration leaves partial table', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'native batch rollback' ? { ...entry, value: { rejected: true, table: { name: 'auth_failed_migration_probe' } } } : entry) }],
});
type ConfigurationPlan = { name: string; missing: 'secret' | 'password'; password?: string };
const configurations: ConfigurationPlan[] = [{ name: 'fails closed instead of issuing an owner cookie with a missing wrapping secret', missing: 'secret' }, ...['', undefined].map(password => ({ name: 'fails closed with missing owner password ' + password, missing: 'password' as const, password }))];
oracleProperty({
  id: 'auth-lifecycle-configuration', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained missing-root-configuration history, owner login fails closed without a cookie; missing wrapping secret reports server failure.', authority, limits },
  histories: configurations, label: plan => plan.name,
  model: plan => ({ minimum: 400, ...(plan.missing === 'secret' ? { exact: 500 } : {}), cookiePresent: false }),
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const current = { ...env, ...(plan.missing === 'secret' ? { COOKIE_SECRET: '' } : { OWNER_PASSWORD: plan.password }) } as Env;
    const response = await withEnv('https://' + (plan.missing === 'secret' ? 'missing-secret' : 'missing-owner') + '.example.test/blyg/studio/login', current, { method: 'POST', body: new URLSearchParams({ password: plan.missing === 'secret' ? env.OWNER_PASSWORD : '' }) });
    observe('missing root configuration', { status: response.status, cookiePresent: response.headers.get('set-cookie') !== null });
  }),
  check: (_plan, trace, expected) => {
    if (!trace.length) return pass;
    const actual = trace[0].value as { status?: number; cookiePresent?: boolean };
    return differs('missing root configuration', 'native lifecycle authority', { statusAllowed: typeof actual.status === 'number' && actual.status >= expected.minimum && (expected.exact === undefined || actual.status === expected.exact), cookiePresent: actual.cookiePresent }, { statusAllowed: true, cookiePresent: expected.cookiePresent })
      ?? (trace[1] ? differs('native lifecycle completion', 'native lifecycle authority', trace.slice(1), [fact('lifecycle complete', true)]) : undefined) ?? pass;
  },
  calibrations: [{ name: 'missing configuration creates owner cookie', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'missing root configuration' ? { ...entry, value: { status: 500, cookiePresent: true } } : entry) }],
});
const relogin = async (f: Issued) => (await f.request('/blyg/studio/login', { method: 'POST', body: new URLSearchParams({ password: env.OWNER_PASSWORD }) })).headers.get('set-cookie')!.split(';')[0];
const listedEnd = async (f: Issued, cookie: string) => {
  const listing = await (await f.request('/blyg/api/authorizations', { headers: { cookie } })).json() as { items: { clientId: string; expiresAt?: number }[] };
  return listing.items.filter(item => item.clientId === f.client.client_id).map(item => item.expiresAt ?? null);
};
const presented = async (response: Response) => {
  const value = await response.json() as { access_token?: string; refresh_token?: string; error?: string };
  return { value, fact: { status: response.status, access: Boolean(value.access_token), refresh: Boolean(value.refresh_token), error: value.error ?? null } };
};
const renewed = { status: 200, access: true, refresh: true, error: null }, refused = { status: 400, access: false, refresh: false, error: 'invalid_grant' };
// A chain is a list of waits, each ending in one refresh with the newest
// refresh token. The window is idle time since that token was issued, not the
// grant's age, so a chain renewed every 89 days lives past a year and past the
// owner's 30-day native session. A refused token stays refused: no later
// refresh in the chain has a newer one to present.
const day = 86400, idleWindow = 90 * day, nativeSession = 30 * day;
const offline = [
  { name: 'refreshes one second before ninety idle days', gaps: [idleWindow - 1] },
  { name: 'refuses a refresh token idle for ninety days', gaps: [idleWindow] },
  { name: 'renews past the native session and the old thirty-day mark', gaps: [29 * day, 2 * day] },
  { name: 'keeps a chain renewed every 89 days alive past a year', gaps: [89 * day, 89 * day, 89 * day, 89 * day, 89 * day] },
  { name: 'keeps a lapsed chain refused', gaps: [60 * day, idleWindow, 3600] },
];
oracleProperty({
  id: 'auth-lifecycle-offline', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: {
    statement: 'For every offline-grant refresh chain, a refresh presented less than ninety days after its refresh token was issued succeeds and its access works, whatever the grant\'s age and after the owner\'s native session has ended; a refresh token presented ninety days or more after it was issued is refused with invalid_grant and no credential, and the chain stays refused; Client access lists the grant until ninety days after it was last issued.',
    authority: 'Decision by Kyle Mathews (GitHub KyleAMathews) and Venkatesh Rao (GitHub vgururao), 2026-12-21: OAuth grants have no absolute deadline and end after 90 days without a refresh (studio#245); RFC9700 §4.14.2; ' + authority,
    limits: 'Five enumerated chains over the public Worker routes with a controlled Date; the native session ends on its own 30-day clock. Waits are whole seconds, so the boundary is checked one second either side. With a real clock the listed end can be one second after the refresh token\'s end, when an issuance crosses a second boundary: the provider and Studio read the clock separately.',
  },
  histories: offline, label: plan => plan.name,
  model: plan => {
    const expected = [fact('OAuth issuance', 200)];
    let elapsed = 0, live = true, lastIssued = 0;
    for (const gap of plan.gaps) {
      elapsed += gap; live &&= gap < idleWindow;
      expected.push(fact('native session live', elapsed < nativeSession), fact('offline refresh', live ? renewed : refused));
      if (live) { expected.push(fact('renewed access', 200)); lastIssued = elapsed; }
    }
    // Client access lists the grant until ninety days after it was last issued.
    const end = lastIssued + idleWindow;
    expected.push(fact('listed grant', end > elapsed + 60 ? [end] : []));
    return expected;
  },
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const now = Math.floor(Date.now() / 1000) * 1000; vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now);
    try {
      const f = await issue(observe);
      let token = f.tokens.refresh_token, at = now;
      for (const gap of plan.gaps) {
        at += gap * 1000; vi.setSystemTime(at);
        const sessions = await env.DB.prepare('SELECT COUNT(*) AS live FROM "session" WHERE expiresAt > ?').bind(new Date(at).toISOString()).first<{ live: number }>();
        observe('native session live', (sessions?.live ?? 0) > 0);
        const { value, fact: step } = await presented(await refresh({ ...f, tokens: { ...f.tokens, refresh_token: token } }));
        observe('offline refresh', step);
        if (!value.access_token || !value.refresh_token) continue;
        observe('renewed access', (await f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + value.access_token } })).status);
        token = value.refresh_token;
      }
      vi.setSystemTime(at + 60_000);
      // Ends are recorded as seconds after the chain's first issuance.
      observe('listed grant', (await listedEnd(f, await relogin(f))).map(end => end === null ? null : end - now / 1000));
    } finally { vi.useRealTimers(); }
  }), check: compare,
  calibrations: [
    { name: 'an idle refresh token is accepted', law: 'native lifecycle authority', history: { enumerated: 1 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'offline refresh' ? { ...entry, value: renewed } : entry) },
    { name: 'the chain ends at the old thirty-day mark', law: 'native lifecycle authority', history: { enumerated: 2 }, corrupt: trace => { let seen = 0; return trace.map(entry => entry.checkpoint === 'offline refresh' && seen++ === 1 ? { ...entry, value: refused } : entry); } },
    { name: 'a refusal still carries credentials', law: 'native lifecycle authority', history: { enumerated: 1 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'offline refresh' ? { ...entry, value: { ...refused, access: true } } : entry) },
    { name: 'a lapsed grant stays listed', law: 'native lifecycle authority', history: { enumerated: 4 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'listed grant' ? { ...entry, value: [1] } : entry) },
  ],
});
// Reuse detection is what makes an open-ended grant acceptable (studio#245):
// a rotated refresh token presented again ends its grant whenever it comes
// back, however long ago it was issued or rotated, and whether or not the
// native session it was issued in still lives. Each history renews a chain,
// then presents one earlier token from it a minute after the last renewal, and
// then the newest token. The replayed token is refused; the newest is refused
// because its grant is gone, and Client access no longer lists the grant.
const reuseHistories: { name: string; gaps: number[]; replay: number; replayScope?: string }[] = [
  { name: 'catches a replay one day into the chain', gaps: [day], replay: 0 },
  { name: 'catches a replay after the native session ended', gaps: [29 * day, 2 * day], replay: 1 },
  { name: 'catches a replay of a token rotated eighty-nine days ago', gaps: [89 * day, 89 * day], replay: 1 },
  { name: 'catches a replay of a token issued more than ninety days ago', gaps: [89 * day, 2 * day], replay: 0 },
  { name: 'catches a replay of the first token of a chain past a year', gaps: [30 * day, 89 * day, 89 * day, 89 * day, 89 * day], replay: 0 },
  { name: 'catches a replay of a middle token issued more than ninety days ago', gaps: [10 * day, 85 * day, 85 * day], replay: 1 },
  { name: 'catches a replay that drops offline_access from its scope', gaps: [day], replay: 0, replayScope: 'owner:read' },
];
oracleProperty({
  id: 'auth-lifecycle-offline-reuse', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: {
    statement: 'For every offline-grant refresh chain in which an earlier, already rotated refresh token is presented again, that presentation is refused with invalid_grant and ends the grant: its newest refresh token is refused and Client access no longer lists it, whatever the replayed token\'s age and whether or not its native session has ended.',
    authority: 'Decision by Kyle Mathews (GitHub KyleAMathews) and Venkatesh Rao (GitHub vgururao), 2026-12-21, studio#245: keep reuse detection in the oracle alongside the refresh chain past a year; RFC9700 §4.14.2; ' + authority,
    limits: 'Seven enumerated chains over the public Worker routes with a controlled Date; one replay per chain, a minute after the last renewal, one of them naming a scope without offline_access. Concurrent replays and the provider\'s reuse interval (0 here) are not claimed.',
  },
  histories: reuseHistories, label: plan => plan.name,
  model: plan => [fact('OAuth issuance', 200), ...plan.gaps.map(() => fact('chain refresh', renewed)), fact('replayed refresh', refused), fact('newest refresh', refused), fact('listed grant', [])],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const now = Math.floor(Date.now() / 1000) * 1000; vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now);
    try {
      const f = await issue(observe), tokens = [f.tokens.refresh_token];
      let at = now;
      for (const gap of plan.gaps) {
        at += gap * 1000; vi.setSystemTime(at);
        const step = await presented(await refresh({ ...f, tokens: { ...f.tokens, refresh_token: tokens.at(-1)! } }));
        observe('chain refresh', step.fact);
        if (!step.value.refresh_token) return;
        tokens.push(step.value.refresh_token);
      }
      vi.setSystemTime(at += 60_000);
      const replay = new URLSearchParams({ grant_type: 'refresh_token', client_id: f.client.client_id, refresh_token: tokens[plan.replay], resource: f.base + '/blyg/api', ...plan.replayScope ? { scope: plan.replayScope } : {} });
      observe('replayed refresh', (await presented(await f.request(f.issuer + '/oauth2/token', { method: 'POST', body: replay }))).fact);
      vi.setSystemTime(at += 1000);
      observe('newest refresh', (await presented(await refresh({ ...f, tokens: { ...f.tokens, refresh_token: tokens.at(-1)! } }))).fact);
      observe('listed grant', await listedEnd(f, await relogin(f)));
    } finally { vi.useRealTimers(); }
  }), check: compare,
  calibrations: [
    { name: 'an old replay leaves the grant live', law: 'native lifecycle authority', history: { enumerated: 3 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'newest refresh' ? { ...entry, value: renewed } : entry) },
    { name: 'a replayed grant stays listed', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'listed grant' ? { ...entry, value: [1] } : entry) },
  ],
});
// A refresh may ask for less than the grant holds (RFC6749 §6), but the grant
// keeps offline_access. Without it the provider would issue a refresh token
// bound to the owner's native session, which is not rotated and outlives the
// one hour Client access lists it for. So a refresh that names a scope without
// offline_access is refused, and the refresh token it presented is left as it
// was: the follow-up refresh, which names no scope, renews with that same
// token. A narrower scope that keeps offline_access renews, and the follow-up
// uses the token it issued. Each history narrows once, a day or a month and a
// day after issuance, the second after the native session has ended, or at the
// instant the refresh token lapses, when it is refused as every lapsed refresh
// token is, with invalid_grant, whatever scope it names.
// The scope is judged only after the client has authenticated. A client
// registered with a secret that presents a wrong one, or none, gets
// invalid_client whatever scope it names and whether or not its token is live,
// as on every other refresh, so the answer never tells a caller without the
// secret whether a refresh token still works; the token is not spent. A public
// client authenticates by its client_id alone. Confidential histories vary
// where the secret travels (the form or HTTP Basic) and whether it is right,
// wrong or missing, a day after issuance and at the lapse.
type NarrowedPlan = { wait: number; scope: string; clientAuth?: ClientAuth; secret?: 'right' | 'wrong' | 'missing' };
const narrowedHistories: NarrowedPlan[] = [
  ...[day, nativeSession + day, idleWindow].flatMap(wait => ['owner:read', 'owner:read offline_access'].map(scope => ({ wait, scope }))),
  ...[day, idleWindow].flatMap(wait => ['owner:read', 'owner:read offline_access'].flatMap(scope => (['client_secret_post', 'client_secret_basic'] as const).flatMap(clientAuth => (['right', 'wrong', 'missing'] as const).map(secret => ({ wait, scope, clientAuth, secret }))))),
];
const clientRefused = { status: 401, access: false, refresh: false, error: 'invalid_client' };
const scopeRefused = { status: 400, access: false, refresh: false, error: 'invalid_scope' };
oracleProperty({
  id: 'auth-lifecycle-narrowed-refresh', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: {
    statement: 'For every offline grant, a refresh whose client authentication fails is refused with invalid_client and no credential, whatever scope it names, and its refresh token keeps working. A refresh from an authenticated client that drops offline_access from its scope is refused with invalid_scope and no credential, and the grant and its refresh token keep working as before: the same refresh token then renews, its access works, and Client access lists the grant until ninety days after it was last issued; a narrower scope that keeps offline_access renews; a refresh token presented ninety days or more after it was issued is refused with invalid_grant whatever scope it names.',
    authority: 'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: a refresh that drops offline_access from an offline grant is refused with invalid_scope, and the grant and its refresh token keep working as before (studio#245); decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: a refresh whose client authentication fails is refused with invalid_client whatever scope it names, and its refresh token keeps working (PR #250 review); RFC6749 §6, §5.2; ' + authority,
    limits: 'Thirty enumerated histories over the public Worker routes with a controlled Date. Six from a public client: one narrowed refresh a day, thirty-one days, or exactly ninety days after issuance, dropping or keeping offline_access. Twenty-four from a client registered with a secret: a day or exactly ninety days after issuance, either scope, the secret in the form or in HTTP Basic, right, wrong or missing. A narrowed replay of a rotated token is judged by auth-lifecycle-offline-reuse. Other scope subsets, repeated narrowing, private_key_jwt clients and unregistered client ids are not claimed.',
  },
  histories: narrowedHistories, label: plan => (plan.scope.includes('offline_access') ? 'keeps' : 'drops') + ' offline_access after ' + plan.wait / day + ' days' + (plan.clientAuth ? ', ' + plan.secret + ' secret by ' + plan.clientAuth : ''),
  model: plan => {
    const kept = plan.scope.split(' ').includes('offline_access');
    // Client authentication comes first (RFC6749 §5.2, §6): a secret that is
    // wrong or missing is refused before the token or its scope is judged, and
    // the follow-up refresh, with the right secret, finds the token unspent.
    const narrowed = plan.secret && plan.secret !== 'right' ? clientRefused : kept ? renewed : scopeRefused;
    // A lapsed refresh token is refused whatever it asks for (auth-lifecycle-offline).
    if (plan.wait >= idleWindow) return [fact('OAuth issuance', 200), fact('native session live', false), fact('narrowed refresh', narrowed === clientRefused ? clientRefused : refused), fact('follow-up refresh', refused)];
    // Client access lists the grant until ninety days after its last issuance,
    // the follow-up refresh a second after the narrowed one.
    return [fact('OAuth issuance', 200), fact('native session live', plan.wait < nativeSession), fact('narrowed refresh', narrowed), fact('follow-up refresh', renewed), fact('renewed access', 200), fact('listed grant', [plan.wait + 1 + idleWindow])];
  },
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const now = Math.floor(Date.now() / 1000) * 1000; vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now);
    try {
      const f = await issue(observe, plan.clientAuth);
      let at = now + plan.wait * 1000; vi.setSystemTime(at);
      const sessions = await env.DB.prepare('SELECT COUNT(*) AS live FROM "session" WHERE expiresAt > ?').bind(new Date(at).toISOString()).first<{ live: number }>();
      observe('native session live', (sessions?.live ?? 0) > 0);
      // A missing secret sends no Basic header and no client_secret: the client names itself in the form.
      const narrowedBy = clientCredentials(f.client, plan.clientAuth, plan.secret === 'wrong' ? 'not-the-secret' : plan.secret === 'missing' ? null : f.client.client_secret ?? null);
      const body = new URLSearchParams({ grant_type: 'refresh_token', ...narrowedBy.body, refresh_token: f.tokens.refresh_token, resource: f.base + '/blyg/api', scope: plan.scope });
      const narrowed = await presented(await f.request(f.issuer + '/oauth2/token', { method: 'POST', headers: narrowedBy.headers, body }));
      observe('narrowed refresh', narrowed.fact);
      vi.setSystemTime(at += 1000);
      const followUpBy = clientCredentials(f.client, plan.clientAuth);
      const followUp = await presented(await f.request(f.issuer + '/oauth2/token', { method: 'POST', headers: followUpBy.headers, body: new URLSearchParams({ grant_type: 'refresh_token', ...followUpBy.body, refresh_token: narrowed.value.refresh_token ?? f.tokens.refresh_token, resource: f.base + '/blyg/api' }) }));
      observe('follow-up refresh', followUp.fact);
      if (!followUp.value.access_token) return;
      observe('renewed access', (await f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + followUp.value.access_token } })).status);
      vi.setSystemTime(at + 60_000);
      observe('listed grant', (await listedEnd(f, await relogin(f))).map(end => end === null ? null : end - now / 1000));
    } finally { vi.useRealTimers(); }
  }), check: compare,
  calibrations: [
    { name: 'a refresh without offline_access renews', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'narrowed refresh' ? { ...entry, value: renewed } : entry) },
    { name: 'a refused narrowing spends its refresh token', law: 'native lifecycle authority', history: { enumerated: 2 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'follow-up refresh' ? { ...entry, value: refused } : entry) },
    { name: 'a lapsed narrowing is refused for its scope', law: 'native lifecycle authority', history: { enumerated: 4 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'narrowed refresh' ? { ...entry, value: scopeRefused } : entry) },
    { name: 'a wrong secret learns the narrowing was refused', law: 'native lifecycle authority', history: { enumerated: 7 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'narrowed refresh' ? { ...entry, value: scopeRefused } : entry) },
  ],
});
// A grant recorded before studio#245 kept a fixed deadline thirty days after
// its sign-in, while each of its refresh tokens was good for thirty days after
// that token was issued. A grant refreshed on day 20 therefore has a refresh
// token good until day 50 and a listed end of day 30. Its next refresh joins the
// ninety-day idle window, and the upgrade's migration lists it until its newest
// refresh token lapses, so it is never hidden while it can still be renewed.
// Each history rebuilds that stored shape on a grant issued now (the old
// reference, listed end and refresh-token lifetime), applies the migration, and
// visits on day 35, after the old deadline: the refresh renews only if the old
// refresh token is still live, and the grant is listed exactly while it is.
const legacyDeadline = 30 * day, legacyVisit = 35 * day;
const legacyHistories = [{ tokenEnd: legacyDeadline }, { tokenEnd: 50 * day }, { tokenEnd: 59 * day }];
oracleProperty({
  id: 'auth-lifecycle-legacy-grant', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts', 'src/authorization-api.ts'],
  law: {
    statement: 'For every OAuth grant recorded before the ninety-day idle window, after the upgrade Client access lists it until its newest refresh token lapses, even past its old thirty-day deadline; a refresh while that token is live renews into the idle window, and one after it lapses is refused.',
    authority: 'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21: grants approved before studio#245 join the idle window at their next refresh, including ones past their old deadline, and a one-off migration sets each one\'s listed end from its refresh token, so none is hidden while live; migrations/0075_oauth_grant_idle.sql; ' + authority,
    limits: 'Three enumerated grants over the public Worker routes with a controlled Date, their pre-upgrade shape rebuilt in storage; one refresh token per grant and one visit, on day 35. Old code refreshing between the migration and the deploy is not claimed.',
  },
  histories: legacyHistories, label: plan => 'refresh token good until day ' + plan.tokenEnd / day,
  model: plan => {
    const live = plan.tokenEnd > legacyVisit;
    return [fact('OAuth issuance', 200), fact('legacy grant listed', [plan.tokenEnd]), fact('listed after old deadline', live ? [plan.tokenEnd] : []),
      fact('legacy refresh', live ? renewed : refused), ...live ? [fact('renewed access', 200), fact('listed after renewal', [legacyVisit + idleWindow])] : []];
  },
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const now = Math.floor(Date.now() / 1000) * 1000; vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now);
    try {
      const f = await issue(observe), second = now / 1000;
      const row = (await env.DB.prepare('SELECT referenceId FROM oauthRefreshToken WHERE clientId = ?').bind(f.client.client_id).first<{ referenceId: string }>())!;
      const version = row.referenceId.split('.')[0];
      await env.DB.batch([
        env.DB.prepare('UPDATE oauthRefreshToken SET referenceId = ?, expiresAt = ? WHERE clientId = ?').bind(version + '.' + (second + legacyDeadline), new Date(now + plan.tokenEnd * 1000).toISOString(), f.client.client_id),
        env.DB.prepare('UPDATE oauth_authorizations SET expires = ? WHERE client_id = ?').bind(second + legacyDeadline, f.client.client_id),
      ]);
      const statements = legacyGrantMigration.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim();
      if (statements) await env.DB.exec(statements);
      const relative = async (cookie: string) => (await listedEnd(f, cookie)).map(end => end === null ? null : end - second);
      vi.setSystemTime(now + day * 1000);
      observe('legacy grant listed', await relative(await relogin(f)));
      vi.setSystemTime(now + legacyVisit * 1000);
      const cookie = await relogin(f);
      observe('listed after old deadline', await relative(cookie));
      const step = await presented(await refresh(f));
      observe('legacy refresh', step.fact);
      if (!step.value.access_token) return;
      observe('renewed access', (await f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + step.value.access_token } })).status);
      vi.setSystemTime(now + legacyVisit * 1000 + 60_000);
      observe('listed after renewal', await relative(cookie));
    } finally { vi.useRealTimers(); }
  }), check: compare,
  calibrations: [
    { name: 'a live legacy grant is hidden after its old deadline', law: 'native lifecycle authority', history: { enumerated: 1 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'listed after old deadline' ? { ...entry, value: [] } : entry) },
    { name: 'a lapsed legacy refresh token renews', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'legacy refresh' ? { ...entry, value: renewed } : entry) },
  ],
});
// An access token lasts one hour, and the owner's Studio sign-in that was live
// when it was issued does not shorten it. A token issued half an hour, or one
// second, before that sign-in ends works until its own hour is up, and one
// from a code exchange made a minute before the sign-in ends does too. The
// sign-in ends on its own 30-day clock; for the exchange the driver moves the
// stored sign-in's end to a minute after the exchange, the state a consent in
// the sign-in's last minutes leaves. Each access is one GET of the owner API.
const accessAfterSignIn = [
  { name: 'keeps a refreshed token past the end of the sign-in', via: 'refresh', issuedAt: nativeSession - 1800, checks: [nativeSession + 60, nativeSession - 1800 + 3599, nativeSession - 1800 + 3600] },
  { name: 'keeps a token refreshed a second before the sign-in ends', via: 'refresh', issuedAt: nativeSession - 1, checks: [nativeSession + 1] },
  { name: 'keeps the first token when consent came just before the sign-in ends', via: 'exchange', issuedAt: 0, checks: [120, 3600] },
  { name: 'keeps a token refreshed while the sign-in has weeks to run', via: 'refresh', issuedAt: day, checks: [day + 60] },
] as const;
oracleProperty({
  id: 'auth-lifecycle-session-end-access', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth.ts#verifyBearer', 'src/oauth-routes.ts'],
  law: {
    statement: 'For every live OAuth grant, an access token it issued is accepted until its own one-hour expiry, whether or not the Studio sign-in it was issued during has ended.',
    authority: 'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: if a grant is valid, its access token works as long as it is supposed to, whatever happens to the Studio sign-in (studio#245); decision #31 (delegated access survives the owner\'s sessions); ' + authority,
    limits: 'Four enumerated histories over the public Worker routes with a controlled Date; tokens from a refresh or a code exchange, read through the owner REST API. Sign-out and password reset end the sign-in by other routes and are not exercised here. Token introspection and UserInfo still ask the provider, which treats a token as inactive once its sign-in has ended.',
  },
  histories: accessAfterSignIn, label: plan => plan.name,
  // The token is accepted while its hour lasts and refused at its end.
  model: plan => [fact('OAuth issuance', 200), ...plan.via === 'refresh' ? [fact('access refresh', renewed)] : [], ...plan.checks.map(at => fact('access at ' + (at - plan.issuedAt) + 's', at < plan.issuedAt + 3600 ? 200 : 401))],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const now = Math.floor(Date.now() / 1000) * 1000; vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now);
    try {
      const f = await issue(observe);
      let token = f.tokens.access_token;
      if (plan.via === 'exchange') await env.DB.prepare('UPDATE "session" SET expiresAt = ?').bind(new Date(now + 60_000).toISOString()).run();
      else {
        vi.setSystemTime(now + plan.issuedAt * 1000);
        const step = await presented(await refresh(f));
        observe('access refresh', step.fact);
        if (!step.value.access_token) return;
        token = step.value.access_token;
      }
      for (const at of plan.checks) {
        vi.setSystemTime(now + at * 1000);
        observe('access at ' + (at - plan.issuedAt) + 's', (await f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + token } })).status);
      }
    } finally { vi.useRealTimers(); }
  }), check: compare,
  calibrations: [
    { name: 'the end of the sign-in cuts the token short', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'access at 1860s' ? { ...entry, value: 401 } : entry) },
    { name: 'a token outlives its hour', law: 'native lifecycle authority', history: { enumerated: 2 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'access at 3600s' ? { ...entry, value: 200 } : entry) },
  ],
});
// A credential issued before revoke-all or a secret rotation is refused before
// the provider rotates it, so presenting it again cannot reach the provider's
// reuse handling, which ends every grant of that client. The histories present
// the stale token zero, one and two times; the client's new grant keeps working.
const staleHistories = [0, 1, 2].map(presentations => ({ presentations }));
oracleProperty({
  id: 'auth-lifecycle-stale-grant', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: {
    statement: 'For every history in which the owner revokes all access and approves the same client again, each presentation of a refresh token issued before revoke-all is refused with invalid_grant, and the new grant\'s refresh and access keep working.',
    authority: 'docs/client-access.md (revoke-all ends earlier grants; a new consent creates a working grant); RFC6749 §5.2; ' + authority,
    limits: 'Zero to two presentations of the stale refresh token, then one refresh of the new grant, over the public Worker routes.',
  },
  histories: staleHistories, label: plan => `presents a pre-revoke-all refresh token ${plan.presentations} times`,
  model: plan => [fact('OAuth issuance', 200), fact('revoke all', 200), fact('new grant exchange', renewed), ...Array.from({ length: plan.presentations }, () => fact('stale refresh', refused)), fact('new grant refresh', renewed), fact('new grant access', 200)],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const f = await issue(observe);
    observe('revoke all', (await f.request('/blyg/api/authorizations', { method: 'DELETE', headers: { cookie: f.owner, Origin: f.base } })).status);
    const consent = await f.request(f.authorize, { headers: { cookie: f.owner, 'Sec-Fetch-Site': 'none' } });
    const handle = (await consent.text()).match(/name="handle" value="([^"]+)"/)?.[1];
    const cookies = [f.owner, ...consent.headers.getSetCookie().map(cookie => cookie.split(';')[0])].join('; ');
    const approval = await f.request(f.issuer + '/consent', { method: 'POST', headers: { cookie: cookies, Origin: f.base }, body: new URLSearchParams([['handle', handle ?? ''], ['decision', 'allow'], ['scope', 'owner:read'], ['scope', 'owner:draft']]) });
    const code = new URL(approval.headers.get('location') ?? 'https://invalid.example').searchParams.get('code') ?? '';
    const exchange = await presented(await f.token(code));
    observe('new grant exchange', exchange.fact);
    if (!exchange.value.refresh_token) return;
    for (let index = 0; index < plan.presentations; index++) observe('stale refresh', (await presented(await refresh(f))).fact);
    const next = await presented(await refresh({ ...f, tokens: { ...f.tokens, refresh_token: exchange.value.refresh_token } }));
    observe('new grant refresh', next.fact);
    if (!next.value.access_token) return;
    observe('new grant access', (await f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + next.value.access_token } })).status);
  }), check: compare,
  calibrations: [{ name: 'a stale replay ends the new grant', law: 'native lifecycle authority', history: { enumerated: 2 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'new grant refresh' ? { ...entry, value: refused } : entry) }],
});
// Before studio#245 a remembered consent was keyed `version.deadlineSecond`,
// the deadline being thirty days after its sign-in. Rows written then are still
// stored. A sign-in exactly thirty days after an old one must not find the old
// row as its own; one second later is the neighbor that never could.
const legacyConsentHistories = [0, 1].map(offset => ({ offset }));
oracleProperty({
  id: 'auth-lifecycle-legacy-consent', owns: ['src/oauth.ts#authorizationServer', 'src/oauth-routes.ts#oauthRoutes'],
  law: {
    statement: 'For every sign-in at or after the old thirty-day deadline of a consent remembered before studio#245, the same client\'s authorization asks for a fresh owner decision.',
    authority: 'studio#231 (consent is remembered within one sign-in); auth-lifecycle-renewed-owner (a renewed sign-in shows a new consent page); ' + authority,
    limits: 'One pre-upgrade consent row, rewritten in place to the old reference shape, and sign-ins at its old deadline and one second later, over the public Worker routes with a controlled Date.',
  },
  histories: legacyConsentHistories, label: plan => `signs in ${plan.offset}s after a pre-upgrade consent's old deadline`,
  model: () => [fact('OAuth issuance', 200), fact('legacy consent rows', 1), fact('later sign-in', 302), fact('later consent page', { status: 200, pending: true })],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const start = Math.floor(Date.now() / 1000); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(start * 1000);
    try {
      const f = await issue(observe);
      const row = await env.DB.prepare('SELECT referenceId FROM oauthConsent WHERE clientId=?').bind(f.client.client_id).first<{ referenceId: string }>();
      const legacy = row!.referenceId.split('.')[0] + '.' + (start + nativeSession);
      observe('legacy consent rows', (await env.DB.prepare('UPDATE oauthConsent SET referenceId=? WHERE clientId=?').bind(legacy, f.client.client_id).run()).meta.changes);
      vi.setSystemTime((start + nativeSession + plan.offset) * 1000);
      const login = await f.request('/blyg/studio/login', { method: 'POST', headers: { Origin: f.base }, body: new URLSearchParams({ password: env.OWNER_PASSWORD }) });
      observe('later sign-in', login.status);
      const cookie = login.headers.get('set-cookie')!.split(';')[0];
      const consent = await f.request(f.authorize, { headers: { cookie, 'Sec-Fetch-Site': 'none' } });
      observe('later consent page', { status: consent.status, pending: /name="handle" value="[^"]+"/.test(await consent.text()) });
    } finally { vi.useRealTimers(); }
  }), check: compare,
  calibrations: [{ name: 'an old consent row is reused', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'later consent page' ? { ...entry, value: { status: 302, pending: false } } : entry) }],
});
// An old provider cookie can still be live after the password session that
// created it expires. The histories sign in again one second before, at and
// after the earlier native session ends, and a day later; dropping that cookie
// is the control. A grant's listed end is ninety days after it was last issued,
// and no sign-in moves it: the earlier grant keeps its own end until a refresh.
const firstLoginSecond = Date.UTC(2026, 10, 1) / 1000;
const previousExchangeSecond = firstLoginSecond + 29 * day;
const firstSessionEnd = firstLoginSecond + nativeSession;
const renewalHistories = [-1, 0, 1, 86400].flatMap(offset =>
  ['retained', 'discarded'].flatMap(providerCookie =>
    [0, 3600].map(waitSeconds => ({ offset, providerCookie, waitSeconds })),
  ),
);
type Renewal = typeof renewalHistories[number];
const renewalSecond = (plan: Renewal) => firstSessionEnd + plan.offset;
const consentSecond = (plan: Renewal) => renewalSecond(plan) + plan.waitSeconds;
const previousRefreshSecond = (plan: Renewal) => consentSecond(plan) + day;

oracleProperty({
  id: 'auth-lifecycle-renewed-owner',
  owns: ['src/oauth.ts#ownerHeaders', 'src/oauth-routes.ts#oauthRoutes'],
  law: {
    statement: 'For every declared owner sign-in and consent history, a fresh bound code exchanges into a working grant of the new sign-in, whose access outlives the earlier native session, listed until ninety days after its exchange; the earlier grant keeps working after the session it was approved in has ended, and its refresh moves its listed end to ninety days after that refresh.',
    authority: 'Decision by Kyle Mathews (GitHub KyleAMathews) and Venkatesh Rao (GitHub vgururao), 2026-12-21: OAuth grants have no absolute deadline and end after 90 days without a refresh (studio#245); docs/client-access.md OAuth and MCP status; RFC6749 §§4.1.2–4.1.3',
    limits: 'Enumerates sign-ins one second before, at and after the earlier native session ends and one day later, with and without that session\'s provider cookie and with immediate or delayed consent, using public API OAuth and the local Worker clock.',
  },
  histories: renewalHistories,
  label: plan => `signs in at earlier session end offset ${plan.offset}s, cookie ${plan.providerCookie}, waits ${plan.waitSeconds}s`,
  // Listed ends follow issuance times in the history. The provider cookie and
  // the sign-in itself do not enter the expected result.
  model: plan => [
    fact('initial grant exchange', 200),
    fact('renewed owner sign-in', 302),
    fact('new consent page', { status: 200, pending: true }),
    fact('new consent callback', { status: 302, code: true }),
    fact('new grant exchange', { status: 200, access: true, refresh: true, error: null }),
    fact('new grant access', 200),
    fact('new grant access after earlier session end', 200),
    fact('listed grant ends', [
      { grant: 'previous', expiresAt: previousExchangeSecond + idleWindow },
      { grant: 'renewed', expiresAt: consentSecond(plan) + idleWindow },
    ]),
    fact('previous grant refresh', 200),
    fact('previous grant access after refresh', 200),
    fact('listed grant ends after previous refresh', [
      { grant: 'previous', expiresAt: previousRefreshSecond(plan) + idleWindow },
      { grant: 'renewed', expiresAt: consentSecond(plan) + idleWindow },
    ]),
  ],
  // Use the real mounted sign-in, authorize, consent and token handlers. A new
  // client registration requires a new approval even if the old consent is live.
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(firstLoginSecond * 1000);
      const f = await flow({ afterOwnerLogin: () => vi.setSystemTime(previousExchangeSecond * 1000) });
      const oldApproval = await f.decide('browser-a', true);
      const previous = await f.token(new URL(oldApproval.headers.get('location')!).searchParams.get('code')!);
      observe('initial grant exchange', previous.status);
      const original = await previous.json() as { refresh_token?: string };
      if (!original.refresh_token) return;

      vi.setSystemTime(renewalSecond(plan) * 1000);
      const heldCookie = plan.providerCookie === 'retained' ? f.binding : '';
      const login = await f.request('/blyg/studio/login', {
        method: 'POST', headers: { cookie: heldCookie, Origin: f.base },
        body: new URLSearchParams({ password: env.OWNER_PASSWORD }),
      });
      observe('renewed owner sign-in', login.status);
      const storedCookies = new Map<string, string>();
      for (const value of heldCookie.split('; ').filter(Boolean)) storedCookies.set(value.split('=')[0], value);
      const acceptCookies = (response: Response) => {
        for (const value of response.headers.getSetCookie()) {
          const entry = value.split(';')[0];
          storedCookies.set(entry.split('=')[0], entry);
        }
      };
      const browserCookies = () => [...storedCookies.values()].join('; ');
      acceptCookies(login);
      vi.setSystemTime(consentSecond(plan) * 1000);
      const registration = await f.request(f.issuer + '/oauth2/register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirect_uris: [f.redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
      });
      const client = await registration.json() as { client_id: string };
      const authorize = new URL(f.authorize);
      authorize.searchParams.set('client_id', client.client_id);
      const consent = await f.request(authorize.href, { headers: { cookie: browserCookies(), 'Sec-Fetch-Site': 'none' } });
      const handle = (await consent.text()).match(/name="handle" value="([^"]+)"/)?.[1];
      observe('new consent page', { status: consent.status, pending: Boolean(handle) });
      if (!handle) return;
      acceptCookies(consent);
      const approval = await f.request(f.issuer + '/consent', {
        method: 'POST', headers: { cookie: browserCookies(), Origin: f.base },
        body: new URLSearchParams([['handle', handle], ['decision', 'allow'], ['scope', 'owner:read'], ['scope', 'owner:draft']]),
      });
      const location = approval.headers.get('location');
      const code = location && new URL(location).searchParams.get('code');
      observe('new consent callback', { status: approval.status, code: Boolean(code) });
      if (!code) return;
      const exchange = await f.token(code, { client_id: client.client_id });
      const tokens = await exchange.json() as { access_token?: string; refresh_token?: string; error?: string };
      observe('new grant exchange', { status: exchange.status, access: Boolean(tokens.access_token), refresh: Boolean(tokens.refresh_token), error: tokens.error ?? null });
      if (!tokens.access_token) return;
      observe('new grant access', (await f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + tokens.access_token } })).status);
      // The new grant belongs to the new sign-in, so its access outlives the
      // earlier native session. Granted inside that session, it would end with it.
      vi.setSystemTime((Math.max(consentSecond(plan), firstSessionEnd) + 1) * 1000);
      observe('new grant access after earlier session end', (await f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + tokens.access_token } })).status);
      const grantNames = new Map([[f.client.client_id, 'previous'], [client.client_id, 'renewed']]);
      const listed = async (checkpoint: string) => {
        const grants = await f.request('/blyg/api/authorizations', { headers: { cookie: browserCookies() } });
        const listing = await grants.json() as { items: { clientId: string; expiresAt?: number }[] };
        observe(checkpoint, listing.items.map(grant => ({
          grant: grantNames.get(grant.clientId) ?? 'unexpected', expiresAt: grant.expiresAt ?? null,
        })).sort((left, right) => left.grant.localeCompare(right.grant)));
      };
      await listed('listed grant ends');

      vi.setSystemTime(previousRefreshSecond(plan) * 1000);
      const refreshed = await f.request(f.issuer + '/oauth2/token', {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'refresh_token', client_id: f.client.client_id, refresh_token: original.refresh_token, resource: f.base + '/blyg/api' }),
      });
      observe('previous grant refresh', refreshed.status);
      if (!refreshed.ok) return;
      const successor = await refreshed.json() as { access_token: string };
      observe('previous grant access after refresh', (await f.request('/blyg/api/settings', { headers: { Authorization: 'Bearer ' + successor.access_token } })).status);
      await listed('listed grant ends after previous refresh');
    } finally {
      vi.useRealTimers();
    }
  }),
  check: compare,
  calibrations: [
    {
      name: 'a sign-in dates the earlier grant',
      law: 'native lifecycle authority',
      history: { enumerated: 0 },
      corrupt: trace => trace.map(entry => entry.checkpoint === 'listed grant ends'
        ? { ...entry, value: [
          { grant: 'previous', expiresAt: renewalSecond(renewalHistories[0]) + idleWindow },
          { grant: 'renewed', expiresAt: consentSecond(renewalHistories[0]) + idleWindow },
        ] }
        : entry),
    },
    {
      name: 'the new grant is bound to the earlier session',
      law: 'native lifecycle authority',
      history: { enumerated: 0 },
      corrupt: trace => trace.map(entry => entry.checkpoint === 'new grant access after earlier session end' ? { ...entry, value: 401 } : entry),
    },
    {
      name: 'a refresh leaves the listed end in place',
      law: 'native lifecycle authority',
      history: { enumerated: 0 },
      corrupt: trace => trace.map(entry => entry.checkpoint === 'listed grant ends after previous refresh'
        ? { ...entry, value: [
          { grant: 'previous', expiresAt: previousExchangeSecond + idleWindow },
          { grant: 'renewed', expiresAt: consentSecond(renewalHistories[0]) + idleWindow },
        ] }
        : entry),
    },
  ],
});

const verifiers = [undefined, '', 'b'.repeat(43)].map(verifier => ({ verifier }));
oracleProperty({
  id: 'auth-lifecycle-verifier', owns: ['src/auth.ts', 'src/oauth.ts#authorizationServer', 'src/oauth-routes.ts'],
  law: { statement: 'For every retained missing, empty or wrong syntactically valid PKCE verifier, code exchange is denied with an error and without access-token material.', authority: authority + '; RFC7636 §4.6', limits },
  histories: verifiers, label: plan => 'rejects omitted, empty or grammatically valid wrong verifier ' + plan.verifier,
  model: () => [fact('PKCE exchange', { status: 400, tokenAbsent: true, errorPresent: true })],
  driver: async (plan, observe) => withLifecycleStorage(observe, async () => {
    const f = await flow(), approval = await f.decide('browser-a', true), code = new URL(approval.headers.get('location')!).searchParams.get('code')!;
    const form = new URLSearchParams({ grant_type: 'authorization_code', code, client_id: f.client.client_id, redirect_uri: f.redirect, resource: f.base + '/blyg/api' }); if (plan.verifier !== undefined) form.set('code_verifier', plan.verifier);
    const response = await f.request(f.issuer + '/oauth2/token', { method: 'POST', body: form }), value = await response.json() as { access_token?: string; error?: string };
    observe('PKCE exchange', { status: response.status, tokenAbsent: value.access_token === undefined, errorPresent: Boolean(value.error) });
  }), check: compare,
  calibrations: [{ name: 'wrong verifier receives access token', law: 'native lifecycle authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'PKCE exchange' ? { ...entry, value: { status: 200, tokenAbsent: false, errorPresent: false } } : entry) }],
});
