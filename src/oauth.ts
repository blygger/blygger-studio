import { deploymentUrls } from './deployment-urls.ts';
import { betterAuth, type Session } from 'better-auth';
import { jwt, verifyJWT } from 'better-auth/plugins';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { getOAuthProviderApi, oauthProvider, type OAuthOptions } from '@better-auth/oauth-provider';
import { z } from 'zod';
import type { Env } from './types.ts';
import { OWNER_SCOPES, type OwnerAccess } from './permissions.ts';
import { verifySession, sessionAuthenticatedAt } from './auth.ts';
import { hex } from './util.ts';
import { OAuthStorage } from './oauth-storage.ts';

export function authLocations(url: string, env: Env) {
  const { studio: base, issuer, api, mcp } = deploymentUrls(url, env);
  return { base, issuer, api, mcp };
}
export async function hashCredential(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
}
export async function credentialVersion(env: Env) {
  const epoch = (await env.DB.prepare('SELECT epoch FROM oauth_state WHERE id = 1').first<{ epoch: number }>())!.epoch;
  // Delegated grants survive owner-password reset (decision #31). Their
  // authority changes only with signing-secret rotation or explicit revoke-all.
  return hashCredential(JSON.stringify([env.COOKIE_SECRET, epoch]));
}
// An OAuth grant has no absolute deadline (studio#245). It lives while its
// client keeps renewing it: each refresh token is good for REFRESH_IDLE_SECONDS
// after it is issued, and a grant without offline_access ends with its one
// access token. Its referenceId, `version.s<signedInSecond>`, is the provider's
// remembered-consent key, so consent is remembered within one sign-in; the
// second is not a deadline. The `s` keeps it apart from a pre-#245 reference,
// `version.<deadlineSecond>`, still stored with old consents: a sign-in at an
// old deadline's second must not find that consent. A manual token cannot be renewed, so its reference
// carries its fixed end and a grant id: `version.end.grantId`. The native
// provider session (30 days) is not a bound either: an offline_access refresh
// token outlives it and drops the session id (provider 1.7.28).
const REFRESH_IDLE_SECONDS = 90 * 86400;
const ACCESS_SECONDS = 3600, MANUAL_SECONDS = 30 * 86400;
async function grantReference(env: Env, signedInAt: Date, manual = false) {
  const second = Math.floor(new Date(signedInAt).getTime() / 1000);
  return await credentialVersion(env) + '.' + (manual ? second + MANUAL_SECONDS + '.' + crypto.randomUUID() : 's' + second);
}
// Claims are made only when a token is minted, from a reference this file
// wrote. A manual token is minted in the request that made its reference and
// grant id, so it is neither past its end nor revoked yet; an OAuth end is
// counted from now. A reference from before revoke-all or a secret rotation is
// refused here, before the provider rotates its refresh token: once rotated, a
// second presentation would reach the provider's reuse handling, which ends
// every grant of that client, the one approved after revoke-all included.
async function grantClaims(env: Env, scopes: readonly string[], reference = '') {
  const [version, second, grantId] = reference.split('.');
  if (version !== await credentialVersion(env)) throw new APIError('BAD_REQUEST', { error: 'invalid_grant' });
  const grantExpires = grantId ? Number(second) : Math.floor(Date.now() / 1000) + (scopes.includes('offline_access') ? REFRESH_IDLE_SECONDS : ACCESS_SECONDS);
  return { credentialVersion: version, grantExpires, ...(grantId ? { grantId } : {}) };
}
const jwtOptions = { jwks: { keyPairConfig: { alg: 'RS256' as const } } };
const manualBody = z.object({ clientId: z.string(), scope: z.array(z.enum(OWNER_SCOPES)).min(1), resource: z.enum(['api', 'mcp']) }).strict();
const ownerSessionBody = z.union([
  z.object({ oauth_query: z.string(), authenticatedAt: z.number().int() }).strict(),
  z.object({ reuseReplacement: z.literal(true) }).strict(),
  z.object({}).strict(),
]);

/** Exported configuration also supplies the native schema generator. */
export async function betterAuthOptions(url: string, env: Env, manual = false) {
  const locations = authLocations(url, env), path = new URL(locations.issuer).pathname;
  const oauth: OAuthOptions<string[]> = {
    scopes: ['openid', 'offline_access', ...OWNER_SCOPES],
    loginPage: locations.base + '/login', consentPage: locations.issuer + '/consent',
    allowDynamicClientRegistration: true, allowUnauthenticatedClientRegistration: true,
    grantTypes: ['authorization_code', 'refresh_token'],
    accessTokenExpiresIn: manual ? MANUAL_SECONDS : ACCESS_SECONDS, refreshTokenExpiresIn: REFRESH_IDLE_SECONDS,
    resources: [locations.api, locations.mcp], clientRegistrationDefaultResources: [locations.api, locations.mcp],
    clientPrivileges: ({ user }) => user?.id === 'owner',
    postLogin: { page: locations.issuer + '/consent', shouldRedirect: () => false, consentReferenceId: ({ session }) => grantReference(env, session.createdAt) },
    customAccessTokenClaims: ({ referenceId, scopes }) => grantClaims(env, scopes, referenceId),
    extensions: [{ claims: { accessToken: async info => {
      const provider = getOAuthProviderApi(info.ctx, oauth);
      let codeId: string | undefined;
      if (info.grantType === 'authorization_code') codeId = await provider.hashToken(info.ctx.body.code, 'authorization_code');
      if (info.grantType === 'refresh_token') {
        const stored = await provider.hashToken(info.ctx.body.refresh_token, 'refresh_token');
        const row = await info.ctx.context.adapter.findOne<{ authorizationCodeId?: string; expiresAt?: Date | string | number }>({ model: 'oauthRefreshToken', where: [{ field: 'token', value: stored }] });
        // The provider still accepts a refresh token at the instant it expires.
        // With no grant deadline behind it, that instant is the idle window's end.
        if (row?.expiresAt !== undefined && new Date(row.expiresAt).getTime() <= Date.now()) throw new APIError('BAD_REQUEST', { error: 'invalid_grant' });
        codeId = row?.authorizationCodeId;
      }
      if (codeId && await env.DB.prepare('SELECT grant_id FROM oauth_revocations WHERE grant_id = ?').bind(codeId).first()) throw new APIError('BAD_REQUEST', { error: 'invalid_grant' });
      return codeId ? { authorizationCodeId: codeId, grantId: codeId } : {};
    } } }],
  };
  const owner = async (headers?: Headers) => {
    if (/^Bearer(?:\s|$)/i.test(headers?.get('authorization') ?? '') || !await verifySession(env, headers?.get('cookie') ?? undefined)) throw new APIError('UNAUTHORIZED');
    const origin = headers?.get('origin');
    if (origin && origin !== new URL(url).origin || headers?.get('sec-fetch-site') === 'cross-site') throw new APIError('FORBIDDEN');
  };
  return {
    database: env.DB, baseURL: new URL(url).origin, basePath: path,
    secret: await hashCredential(env.COOKIE_SECRET),
    // Dependency failures can carry SQL parameters or credentials in messages
    // and Error stacks. Keep the native logger, but emit only a bounded event.
    logger: { level: 'warn' as const, log: (level: 'debug' | 'info' | 'warn' | 'error') => {
      if (level === 'error') console.error('OAuth provider event', level);
      else console.warn('OAuth provider event', level);
    } },
    // Let the outer Worker sanitize unexpected failures. Better Call preserves
    // native APIError responses, but its fallback otherwise logs raw Errors.
    onAPIError: { throw: true },
    session: { expiresIn: 30 * 86400 },
    // Only the OAuth surface and mounted discovery are forwarded by oauth-routes.
    disabledPaths: ['/token', '/sign-up/email', '/sign-in/email'],
    // Workers do not imply NODE_ENV=production. D1 shares counters across
    // isolates; the proxy must overwrite this authoritative address header.
    rateLimit: { enabled: true, storage: 'database' as const, customRules: { '/internal/owner-login-budget': { window: 60, max: 5 } } },
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] }, defaultCookieAttributes: { path, sameSite: 'lax' as const } },
    plugins: [jwt(jwtOptions), oauthProvider(oauth), {
      id: 'blygger-owner', endpoints: {
        ownerLoginBudget: createAuthEndpoint('/internal/owner-login-budget', { method: 'POST' }, async ctx => ctx.json({ ok: true })),
        ownerSession: createAuthEndpoint('/internal/owner-session', { method: 'POST', metadata: { SERVER_ONLY: true }, body: ownerSessionBody }, async ctx => {
          await owner(ctx.headers);
          let user = await ctx.context.internalAdapter.findUserById('owner');
          if (!user) {
            try { user = await ctx.context.internalAdapter.createUser({ id: 'owner', name: 'Owner', email: 'owner@blygger.invalid', emailVerified: true }, { method: 'admin' }); }
            catch (error) { user = await ctx.context.internalAdapter.findUserById('owner'); if (!user) throw error; }
          }
          // A password continuation uses the same instant as the new Studio
          // cookie, with milliseconds for the provider's signed request check.
          const authenticatedAt = 'authenticatedAt' in ctx.body ? new Date(ctx.body.authenticatedAt) : await sessionAuthenticatedAt(env, ctx.headers?.get('cookie') ?? undefined);
          if (!authenticatedAt) throw new APIError('UNAUTHORIZED');
          // The earlier cookie identifies the browser even if its provider
          // session expires before the second request arrives. The Studio
          // password cookie above supplies the current sign-in.
          const earlierCookie = 'reuseReplacement' in ctx.body && await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
          const replacementKey = earlierCookie
            ? 'owner-bridge:' + await hashCredential(JSON.stringify([locations.issuer, earlierCookie, authenticatedAt.getTime()]))
            : null;
          const findSession = (id: string) => ctx.context.adapter.findOne<Session>({ model: 'session', where: [{ field: 'id', value: id }] });
          const saved = replacementKey ? await new OAuthStorage(env.DB).get(replacementKey) as string | null : null;
          let session = saved ? await findSession(saved) : null;
          if (!session) {
            const candidate = await ctx.context.internalAdapter.createSession(user.id, false, { createdAt: authenticatedAt }, true);
            session = candidate;
            if (replacementKey) {
              // Tabs can send the same earlier cookie before either response
              // arrives. Publish one replacement for this browser and sign-in.
              // Only a session ID is recorded here. The provider holds its cookie.
              const now = Math.floor(Date.now() / 1000);
              const selected = await env.DB.prepare(`INSERT INTO oauth_records(key, value, expires) VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = CASE
                  WHEN oauth_records.expires > ? AND EXISTS (SELECT 1 FROM "session" WHERE id = oauth_records.value)
                  THEN oauth_records.value ELSE excluded.value END, expires = excluded.expires
                RETURNING value`)
                .bind(replacementKey, candidate.id, Math.floor(authenticatedAt.getTime() / 1000) + 30 * 86400, now)
                .first<{ value: string }>().catch(async error => {
                  // A lost response can follow a committed write. Keep the
                  // candidate if a later request can already use it.
                  const recorded = await env.DB.prepare('SELECT value FROM oauth_records WHERE key = ?')
                    .bind(replacementKey).first<{ value: string }>().catch(() => undefined);
                  if (recorded !== undefined && recorded?.value !== candidate.id) {
                    await ctx.context.internalAdapter.deleteSession(candidate.token).catch(() => undefined);
                  }
                  throw error;
                });
              if (selected?.value !== candidate.id) {
                await ctx.context.internalAdapter.deleteSession(candidate.token);
                session = selected && await findSession(selected.value);
              }
            }
          }
          if (!session || session.userId !== user.id || session.expiresAt.getTime() <= Date.now()) throw new APIError('UNAUTHORIZED');
          await setSessionCookie(ctx, { user, session });
          return ctx.json({ ok: true });
        }),
        // A refresh token the provider rotated keeps its row, marked revoked.
        // Presenting it again is reuse at any age, even after the row's own
        // expiry, which the provider checks before it looks for reuse.
        // What the token route needs to know about a presented refresh token
        // before the provider sees it: whether it was already rotated (reuse),
        // whether it can still be renewed, so a refresh may not narrow it, and
        // whether the token request authenticates the client that holds it.
        // The caller passes the token request, whose form and Authorization
        // header the provider reads as it does at its own token endpoint.
        presentedRefresh: createAuthEndpoint('/internal/presented-refresh', { method: 'POST', metadata: { SERVER_ONLY: true }, body: z.object({ token: z.string() }) }, async ctx => {
          const provider = getOAuthProviderApi(ctx, oauth);
          const row = await ctx.context.adapter.findOne<{ clientId: string; authorizationCodeId?: string | null; revoked?: Date | null; expiresAt: Date | string | number }>({ model: 'oauthRefreshToken', where: [{ field: 'token', value: await provider.hashToken(ctx.body.token, 'refresh_token') }] });
          // Any failure to authenticate leaves the answer to the provider's own
          // token endpoint, which authenticates the client before anything else.
          const [authentication] = await Promise.allSettled([Promise.resolve().then(() => provider.authenticateClient({ requireCredentials: false }))]);
          return ctx.json(row ? { client: row.clientId, family: row.authorizationCodeId ?? null, rotated: Boolean(row.revoked), usable: !row.revoked && new Date(row.expiresAt).getTime() > Date.now(), authenticated: authentication.status === 'fulfilled' && authentication.value.clientId === row.clientId } : null);
        }),
        // The provider's own check also refuses a token once the Studio sign-in
        // it was issued during has ended. A live grant's access token works for
        // its whole hour instead (studio#245), so this checks what the provider
        // checks apart from that sign-in: signature, issuer, audience, expiry,
        // and a client that still exists and is not disabled. Callers check
        // the grant itself: its version, end and revocation.
        delegatedAccess: createAuthEndpoint('/internal/access', { method: 'POST', metadata: { SERVER_ONLY: true }, body: z.object({ token: z.string() }) }, async ctx => {
          const payload = await verifyJWT(ctx.body.token, { ...jwtOptions, jwt: { issuer: ctx.context.baseURL, audience: [locations.api, locations.mcp] } });
          const client = typeof payload?.azp === 'string' ? await ctx.context.adapter.findOne<{ disabled?: boolean | null }>({ model: 'oauthClient', where: [{ field: 'clientId', value: payload.azp }] }) : null;
          if (!payload || !client || client.disabled) throw new APIError('UNAUTHORIZED');
          // The provider signs client_id beside azp, so the payload is the answer.
          return ctx.json(payload as Record<string, unknown> & { sub: string; aud: string | string[]; client_id: string });
        }),
        issueManual: createAuthEndpoint('/internal/manual', { method: 'POST', metadata: { SERVER_ONLY: true }, body: manualBody }, async ctx => {
          await owner(ctx.headers);
          const provider = getOAuthProviderApi(ctx, oauth, 'urn:blygger:manual');
          const client = await provider.getClient(ctx.body.clientId), user = await ctx.context.internalAdapter.findUserById('owner');
          if (!client || client.userId !== 'owner' || !user) throw new APIError('UNAUTHORIZED');
          return provider.issueTokens({ client, user, scopes: ctx.body.scope, resources: [locations[ctx.body.resource]], referenceId: await grantReference(env, new Date(Date.now()), true) });
        }),
      },
    }],
  };
}
async function createAuthorizationServer(url: string, env: Env, manual: boolean) {
  const secretVersion = await hashCredential(env.COOKIE_SECRET);
  // D1 batch is atomic: rotate encrypted signing keys when their wrapping secret
  // changes. Native cookies rotate too; credential version rejects old credentials.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM jwks WHERE (SELECT secret_version FROM oauth_state WHERE id=1) IS NOT NULL AND (SELECT secret_version FROM oauth_state WHERE id=1) <> ?').bind(secretVersion),
    env.DB.prepare('UPDATE oauth_state SET secret_version = ? WHERE id=1 AND (secret_version IS NULL OR secret_version <> ?)').bind(secretVersion, secretVersion),
  ]);
  return betterAuth(await betterAuthOptions(url, env, manual));
}
// Cache provider configuration, never credentials or authorization decisions.
// Each DB binding owns an isolated, bounded cache. Live epoch/revocation checks
// remain in verifyBearer so cache hits cannot resurrect a grant.
type AuthorizationServer = Awaited<ReturnType<typeof createAuthorizationServer>>;
const servers = new WeakMap<Env['DB'], { secret: string; configurations: Map<string, Promise<AuthorizationServer>> }>();
export async function authorizationServer(url: string, env: Env, manual = false) {
  const secret = await hashCredential(env.COOKIE_SECRET);
  const key = JSON.stringify([authLocations(url, env).issuer, await hashCredential(env.OWNER_PASSWORD), manual]);
  let cache = servers.get(env.DB);
  if (!cache || cache.secret !== secret) {
    cache = { secret, configurations: new Map() };
    servers.set(env.DB, cache);
  }
  let server = cache.configurations.get(key);
  if (!server) {
    if (cache.configurations.size >= 16) cache.configurations.delete(cache.configurations.keys().next().value!);
    server = createAuthorizationServer(url, env, manual);
    cache.configurations.set(key, server);
    const entry = cache;
    server.catch(() => { if (entry.configurations.get(key) === server) entry.configurations.delete(key); });
  }
  return server;
}
/** Enter the native HTTP limiter before checking the separate owner password.
 * This endpoint is never forwarded by oauth-routes; direct auth.api calls
 * would bypass Better Auth's HTTP rate limiter.
 */
export async function ownerLoginRateLimit(request: Request, env: Env): Promise<Response | null> {
  const server = await authorizationServer(request.url, env);
  const headers = new Headers(request.headers);
  headers.set('Content-Type', 'application/json');
  const response = await server.handler(new Request(authLocations(request.url, env).issuer + '/internal/owner-login-budget', { method: 'POST', headers, body: '{}' }));
  return response.ok ? null : response;
}
export async function ownerHeaders(request: Request, server: Awaited<ReturnType<typeof authorizationServer>>, authenticatedAt?: Date) {
  const headers = new Headers(request.headers);
  const session = await server.api.getSession({ headers });
  // OAuth consent dates the grant from the current password sign-in. A provider
  // session can outlive the sign-in it was created for. Signed login continuations
  // retain milliseconds, while the owner cookie records whole seconds.
  if (session?.user.id === 'owner' && (!authenticatedAt ||
      Math.floor(new Date(session.session.createdAt).getTime() / 1000) === authenticatedAt.getTime() / 1000)) {
    return { headers, cookies: [] as string[] };
  }
  const body: z.infer<typeof ownerSessionBody> = authenticatedAt ? { reuseReplacement: true } : {};
  const response = await server.api.ownerSession({ headers, body, asResponse: true });
  if (!response.ok) throw new Error('Owner bridge failed');
  const cookies = response.headers.getSetCookie();
  const sessionCookies = cookies.map(cookie => cookie.split(';', 1)[0]);
  const replaced = new Set(sessionCookies.map(cookie => cookie.split('=', 1)[0]));
  const retained = (headers.get('cookie') ?? '').split(/;\s*/).filter(cookie => cookie && !replaced.has(cookie.split('=', 1)[0]));
  headers.set('cookie', [...retained, ...sessionCookies].join('; '));
  return { headers, cookies };
}
export function bearerChallenge(url: string, env: Env, resource: 'api' | 'mcp', scope = 'owner:read', insufficient = false) {
  const { base } = authLocations(url, env);
  return `Bearer resource_metadata="${base}/auth/resources/${resource}", scope="${scope}"${insufficient ? ', error="insufficient_scope"' : ''}`;
}
export async function verifyBearer(request: Request, env: Env, resource: 'api' | 'mcp'): Promise<OwnerAccess | null> {
  const header = request.headers.get('authorization');
  if (!header || !/^Bearer\s+\S+$/i.test(header)) return null;
  try {
    const server = await authorizationServer(request.url, env);
    const validated = await server.api.delegatedAccess({ body: { token: header.replace(/^Bearer\s+/i, '') } });
    const audience = Array.isArray(validated.aud) ? validated.aud : [validated.aud];
    const locations = authLocations(request.url, env), accepted = resource === 'api' ? [locations.api] : [locations.mcp];
    if (validated.sub !== 'owner' || validated.cnf || !accepted.some(value => audience.includes(value)) || validated.credentialVersion !== await credentialVersion(env)) return null;
    const now = Math.floor(Date.now() / 1000);
    if (typeof validated.exp !== 'number' || validated.exp <= now || typeof validated.grantExpires !== 'number' || validated.grantExpires <= now) return null;
    if (typeof validated.grantId !== 'string' || await env.DB.prepare('SELECT grant_id FROM oauth_revocations WHERE grant_id = ?').bind(validated.grantId).first()) return null;
    if (typeof validated.authorizationCodeId === 'string' && await env.DB.prepare('SELECT grant_id FROM oauth_revocations WHERE grant_id = ?').bind(validated.authorizationCodeId).first()) return null;
    if (typeof validated.client_id !== 'string' || typeof validated.scope !== 'string') return null;
    return { scope: validated.scope.split(' '), clientId: validated.client_id, userId: 'owner', grantId: validated.grantId };
  } catch { return null; }
}
export async function revokeGrant(_url: string, env: Env, id: string) {
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO oauth_revocations(grant_id) SELECT grant_id FROM oauth_authorizations WHERE grant_id=?').bind(id),
    // Remove the owner's remembered approval before deleting its lookup row.
    // Other same-client access grants remain valid, but a new grant needs consent.
    env.DB.prepare('DELETE FROM oauthConsent WHERE userId=? AND clientId IN (SELECT client_id FROM oauth_authorizations WHERE grant_id=?)').bind('owner', id),
    env.DB.prepare('DELETE FROM oauth_authorizations WHERE grant_id=?').bind(id),
  ]);
}
export async function revokeAll(_url: string, env: Env) {
  await env.DB.prepare('UPDATE oauth_state SET epoch = epoch + 1 WHERE id = 1').run();
  await env.DB.prepare('DELETE FROM oauth_authorizations WHERE version <> ?').bind(await credentialVersion(env)).run();
}
export async function rememberAuthorization(url: string, env: Env, accessToken: string, manual = false) {
  const server = await authorizationServer(url, env), value = await server.api.delegatedAccess({ body: { token: accessToken } });
  if (typeof value.client_id !== 'string' || typeof value.grantId !== 'string') throw new Error('Issued credential has no client');
  const client = await (await server.$context).adapter.findOne<{ name?: string }>({ model: 'oauthClient', where: [{ field: 'clientId', value: value.client_id }] });
  const locations = authLocations(url, env), audiences = Array.isArray(value.aud) ? value.aud : [value.aud];
  const resource = [locations.api, locations.mcp].filter(audience => audiences.includes(audience)).join(' ');
  const epoch = (await env.DB.prepare('SELECT epoch FROM oauth_state WHERE id=1').first<{epoch:number}>())!.epoch;
  if (value.credentialVersion !== await credentialVersion(env)) return false;
  // Recording and the tombstone check share one SQL statement. A completed
  // revoke must win even when issuance already validated the access credential.
  const result = await env.DB.prepare('INSERT INTO oauth_authorizations(grant_id,client_id,name,manual,resource,scopes,created,expires,version) SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM oauth_revocations WHERE grant_id=?) AND (SELECT epoch FROM oauth_state WHERE id=1)=? ON CONFLICT(grant_id) DO UPDATE SET resource=excluded.resource, scopes=excluded.scopes, expires=excluded.expires, version=excluded.version')
    .bind(value.grantId, value.client_id, client?.name ?? value.client_id, manual ? 1 : 0, resource, JSON.stringify(String(value.scope).split(' ').filter(scope => OWNER_SCOPES.includes(scope as typeof OWNER_SCOPES[number]))), Math.floor(Date.now() / 1000), value.grantExpires, value.credentialVersion, value.grantId, epoch).run();
  return result.meta.changes > 0;
}
