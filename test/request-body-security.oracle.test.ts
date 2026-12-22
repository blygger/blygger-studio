/** This oracle owns byte admission before REST item writes and OAuth client
 * registration, at the completed Worker response and persisted-row checkpoints.
 *
 * ```ts
 * POST('/blyg/api/items', bodyOf128Bytes) // → 201 with a 128-byte operator limit
 * POST('/blyg/api/items', bodyOf129Bytes) // → 413 and no inserted item
 * POST('/blyg/studio/auth/oauth2/register', oversizedBody) // → 413, no client
 * ```
 * A media upload (`POST /blyg/api/media`) is admitted by its own limit,
 * `MEDIA_BODY_LIMIT`, not the limit of other writes (session 106: a clip needs
 * more room than any other write); the media history sets other writes' limit
 * far below it, so an upload admitted past that limit shows which one applied.
 * Content-Length is absent, so admission must count the actual body. For every
 * request in these finite histories, bytes above the surface's limit are denied
 * before storage; admitted REST writes remain usable. The pure model counts
 * UTF-8 bytes from the plan and predicts status and storage delta. The driver
 * records actual response status and row-count differences. Fixture failures
 * remain setup errors. This is local byte admission, not an ingress/load claim.
 * Authority: operator limits in docs/auth-deployment-hardening.md and OWASP DoS
 * guidance; OAuth does not prescribe the chosen numeric limit.
 */
import { oracleProperty } from '@tanstack/oracles';
import { env } from 'cloudflare:test';
import { withOracleStorage } from './oracle-storage.ts';
import { flow } from './oauth-flow-driver.ts';
import { completed, exactTrace } from './network-oracle-observations.ts';
type Plan = { name: string; surface: 'rest' | 'oauth' | 'media'; limit: number; bodies: string[] };
const restBody = (bytes: number) => JSON.stringify({ contentMd: 'x'.repeat(bytes - JSON.stringify({ contentMd: '' }).length) });
// A media upload is multipart; an SVG keeps every byte ASCII, so the body's length is its string's.
const BOUNDARY = 'oracle-boundary';
const mediaBody = (bytes: number) => {
  const head = `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="a.svg"\r\nContent-Type: image/svg+xml\r\n\r\n<svg xmlns="http://www.w3.org/2000/svg"><!--`, tail = `--></svg>\r\n--${BOUNDARY}--\r\n`;
  return head + 'x'.repeat(bytes - head.length - tail.length) + tail;
};
/** Every other write's limit while a media history runs, far below its own. */
const OTHER_WRITES = 128;
const histories: Plan[] = [
  { name: 'REST refuses streamed oversized bodies before writing', surface: 'rest', limit: 128, bodies: [restBody(129), restBody(128)] },
  // Session 106: an upload carries a clip, so it has its own budget (MEDIA_BODY_LIMIT), well above other writes'.
  { name: 'a media upload is admitted by its own limit, not the other writes\' limit', surface: 'media', limit: 4096, bodies: [mediaBody(4097), mediaBody(4096)] },
  { name: 'OAuth refuses oversized registration bodies before client storage', surface: 'oauth', limit: 1024 * 1024, bodies: [JSON.stringify({ client_name: 'x'.repeat(1024 * 1024), redirect_uris: ['https://client.example.test/callback'], token_endpoint_auth_method: 'none' })] },
];
// A byte threshold and successful-create rule predict every request, rather
// than storing expected responses in the fixed histories.
const model = (plan: Plan) => plan.bodies.map(body => {
  const admitted = new TextEncoder().encode(body).length <= plan.limit;
  return { checkpoint: 'body admission', value: { status: admitted ? 201 : 413, inserted: admitted ? 1 : 0 } };
});
oracleProperty({
  id: 'request-body-security', owns: ['src/owner-api.ts#createOwnerApi', 'src/oauth-routes.ts'],
  law: { statement: 'For every request in the bounded REST and OAuth body histories, bodies above their surface\'s configured byte limit (MEDIA_BODY_LIMIT for a media upload, API_BODY_LIMIT for other REST writes) return 413 without inserting a row, while the exact REST and media boundaries admit their writes.', authority: 'docs/auth-deployment-hardening.md Work and outbound limits; existing request-body receiving law; decision by Venkat Rao (GitHub vgururao), 2026-12-21: media uploads take 50 MB', limits: 'REST exact 128/129-byte neighbors, media exact 4096/4097-byte neighbors under a 128-byte limit for other writes, and one over-1MiB OAuth request; local Worker/D1, no deployed ingress claim.' },
  histories, label: plan => plan.name, model,
  driver: (plan, observe) => completed(observe, () => withOracleStorage(async () => {
    const f = await flow();
    const table = plan.surface === 'rest' ? 'items' : plan.surface === 'media' ? 'media' : 'oauthClient';
    for (const body of plan.bodies) {
      const before = (await env.DB.prepare('SELECT COUNT(*) AS n FROM ' + table).first<{ n: number }>())!.n;
      const url = plan.surface === 'rest' ? '/blyg/api/items' : plan.surface === 'media' ? '/blyg/api/media' : f.issuer + '/oauth2/register';
      const response = await f.request(url, {
        method: 'POST', headers: { ...(plan.surface === 'oauth' ? {} : { cookie: f.owner }), 'Content-Type': plan.surface === 'media' ? `multipart/form-data; boundary=${BOUNDARY}` : 'application/json' }, body,
      }, plan.surface === 'rest' ? { ...env, API_BODY_LIMIT: String(plan.limit) } : plan.surface === 'media' ? { ...env, API_BODY_LIMIT: String(OTHER_WRITES), MEDIA_BODY_LIMIT: String(plan.limit) } : env);
      const after = (await env.DB.prepare('SELECT COUNT(*) AS n FROM ' + table).first<{ n: number }>())!.n;
      observe('body admission', { status: response.status, inserted: after - before });
    }
  })),
  check: (_plan, trace, expected) => exactTrace(trace, expected, 'body byte admission'),
  calibrations: [{ name: 'oversized write admitted', law: 'body byte admission', history: { enumerated: 0 }, corrupt: trace => trace.map((entry, index) => index ? entry : { ...entry, value: { status: 201, inserted: 1 } }) }],
});
