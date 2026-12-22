/** Media becomes public when it is published publicly, and stays public after
 * withdrawal. Media used only by private versions stays private. This oracle checks real uploads, private reads, pins and avatar changes at the
 * mounted Worker. It owns retention and the owner API's media authority boundary.
 *
 * GET /blyg/media/private.png // → 404 anonymously, 200/no-store for owner reads
 * POST /blyg/api/items/id/publish // → referenced media becomes public
 * POST /blyg/api/items/id/publish({visibility: 'private'}) // → its media stays private
 * POST /blyg/api/items/id/withdraw // → previously published bytes remain public
 * PATCH /blyg/api/settings({avatarMediaId}) // → requires manage and publish
 *
 * An unused inline upload on a withdrawn item is still private. The item having
 * publication history is enough for an appended attachment, but not for inline
 * bytes that no published text showed. Protocol §5.4 keeps a published media URL
 * serving the same bytes; §9 says withdrawal does not cascade. docs/client-access
 * separates read, draft, manage and publish authority at every resource endpoint.
 *
 * For every enumerated lifecycle, anonymous reads reflect whether public
 * publication used the bytes; a private publication never does (decision by
 * Venkat Rao (GitHub vgururao), 2026-11-22), so bytes that only private
 * versions showed stay private until a public version shows them; authorized private reads are HTTPS-only and no-store; published
 * bytes survive pins, later versions and all withdrawals. Public bytes are cached for good
 * only once a public version showed them (an exposed attachment or an avatar is revalidated),
 * and a 416 is never cached, being an answer to one request's range;
 * a token sees a private item's media only with owner:private; only the file's own URL
 * serves it, or, for a clip uploaded with a poster, the poster's URL beside it
 * (`media/{id}/{sha256}.p.jpg`), which serves the poster as image/jpeg to exactly the
 * readers its clip serves, with the clip's cache lifetime, and a poster that is not a JPEG
 * is refused (decision by Venkat Rao (GitHub vgururao), 2026-12-21); and bytes the store no longer holds are not found (decision by
 * Venkat Rao (GitHub vgururao), 2026-12-20). Avatar selection needs
 * publish beside manage, over REST and MCP. The independent model below tracks
 * only publication use, item references and live grant scopes. Driver IDs and
 * credentials are local handles, never model inputs or trace output.
 *
 * Histories are the complete original lifecycle/credential/transport schedules.
 * The driver records response statuses and selected byte/cache observations at
 * each response. Limits: local D1/R2 and these reference syntaxes, not cache recall
 * or deployed ingress. No production visibility helper supplies expectations.
 */
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { makeApp } from '../src/index.ts';
import { testItemRevision, testRevisionBody } from './helpers.ts';
import { withOracleStorage } from './oracle-storage.ts';

type MediaAction =
  | { op: 'create'; item: string; text: string; refs?: string[] }
  | { op: 'upload'; media: string; item?: string; inline?: boolean; bytes?: string; grant?: string; clip?: boolean; poster?: boolean; notJpeg?: number[] }
  | { op: 'edit'; item: string; text: string; refs?: string[] }
  | { op: 'publish' | 'keep' | 'pin' | 'withdraw'; item: string }
  | { op: 'read'; media: string; principal?: string; cleartext?: boolean; bytes?: boolean; cache?: boolean; range?: 'head' | 'beyond'; url?: UrlForm; poster?: boolean }
  | { op: 'lose'; media: string }
  | { op: 'mint'; grant: string; scope: string[]; resource?: 'api' | 'mcp' }
  | { op: 'revoke'; grant: string }
  | { op: 'avatar'; media: string; grant: string; transport?: 'mcp' }
  | { op: 'setting'; grant: string; title: string }
  | { op: 'clear-avatar' };
/** A URL that is not the file's own: the pre-digest spelling, another id, another extension, another digest. */
type UrlForm = 'legacy' | 'unknown' | 'ext' | 'digest';
type Action = MediaAction & { checkpoint?: string };
const IMMUTABLE = 'public, max-age=31536000, immutable', REVALIDATE = 'public, no-cache';
type History = { name: string; ownerFixture?: 'oauth'; actions: Action[] };
const bytes = 'private fixture bytes';
/** A range read asks for the first RANGE_HEAD bytes; 'beyond' asks from one past the end. */
const RANGE_HEAD = 4;
/** A clip's bytes (row 190): an MP4's `ftyp` box first, so the upload's byte check accepts it. */
const CLIP = '\u0000\u0000\u0000\u0018ftypisom clip fixture bytes';
/** A clip's poster (session 106): a JPEG's SOI marker first, so the upload's poster check accepts it. */
const POSTER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode('poster fixture bytes')]);
/** Bytes as the driver reads them back: decoded as UTF-8, which the JPEG marker is not, the same on both sides. */
const asRead = (data: Uint8Array) => new TextDecoder().decode(data);
const histories: History[] = [
  { name: 'unattached uploads stay private while owner previews remain usable', actions: [{ op: 'upload', media: 'a' }, { op: 'read', media: 'a', checkpoint: 'draft bytes are not anonymous publications' }, { op: 'read', media: 'a', principal: 'owner', bytes: true, cache: true }] },
  // A byte range is a read like any other (row 190): the same authority decides it, before
  // which bytes; a range past the end must not answer 416 to someone who may not know the file exists.
  { name: 'a byte range reads with exactly the authority of a whole read', actions: [
    { op: 'upload', media: 'a' }, { op: 'read', media: 'a', range: 'head', cache: true }, { op: 'read', media: 'a', range: 'beyond' },
    { op: 'read', media: 'a', principal: 'owner', range: 'head', bytes: true, cache: true }, { op: 'read', media: 'a', principal: 'owner', range: 'beyond' },
    { op: 'mint', grant: 'read', scope: ['owner:read'] }, { op: 'mint', grant: 'draft', scope: ['owner:draft'] },
    { op: 'read', media: 'a', principal: 'read', range: 'head', bytes: true }, { op: 'read', media: 'a', principal: 'draft', range: 'head' }, { op: 'read', media: 'a', principal: 'draft', range: 'beyond' },
    { op: 'read', media: 'a', principal: 'owner', cleartext: true, range: 'head' },
    { op: 'create', item: 'a', text: 'Ranged media', refs: ['a'] }, { op: 'publish', item: 'a' },
    { op: 'read', media: 'a', range: 'head', bytes: true }, { op: 'read', media: 'a', range: 'beyond' },
    { op: 'withdraw', item: 'a' }, { op: 'read', media: 'a', range: 'head', bytes: true, checkpoint: 'a published media URL keeps serving ranges after withdrawal' },
  ] },
  ...[false, true].map(inline => ({ name: `publication releases its actually visible media (inline=${inline})`, actions: [
    { op: 'create', item: 'a', text: 'Media lifecycle' }, { op: 'upload', media: 'a', item: 'a', inline }, { op: 'read', media: 'a' },
    ...(inline ? [{ op: 'edit', item: 'a', text: '', refs: ['a'] }] : []),
    { op: 'publish', item: 'a' }, { op: 'read', media: 'a' }, { op: 'pin', item: 'a' }, { op: 'edit', item: 'a', text: 'New version without inline image' },
    { op: 'publish', item: 'a' }, { op: 'read', media: 'a' }, { op: 'withdraw', item: 'a' }, { op: 'read', media: 'a' },
  ] as Action[] })),
  ...[false, true].map(inline => ({ name: `withdrawal keeps published media and leaves later uploads private (inline=${inline})`, actions: [
    { op: 'create', item: 'a', text: 'Withdrawn media' }, { op: 'upload', media: 'a', item: 'a', inline },
    ...(inline ? [{ op: 'edit', item: 'a', text: '', refs: ['a'] }] : []),
    { op: 'publish', item: 'a' }, { op: 'read', media: 'a' }, { op: 'withdraw', item: 'a' }, { op: 'read', media: 'a', bytes: true, checkpoint: 'a published media URL keeps serving after withdrawal' },
    ...(inline ? [{ op: 'upload', media: 'later', item: 'a', inline: true, bytes: 'later fixture bytes' }, { op: 'read', media: 'later' }] : []),
  ] as Action[] })),
  { name: 'an inline upload not placed in published text remains private', actions: [{ op: 'create', item: 'a', text: 'No image' }, { op: 'upload', media: 'a', item: 'a', inline: true }, { op: 'publish', item: 'a' }, { op: 'read', media: 'a' }] },
  ...[false, true].map(inline => ({ name: `bytes shown only by private versions stay private until raised (inline=${inline})`, actions: [
    { op: 'create', item: 'a', text: 'Kept media' }, { op: 'upload', media: 'a', item: 'a', inline },
    ...(inline ? [{ op: 'edit', item: 'a', text: '', refs: ['a'] }] : []),
    { op: 'keep', item: 'a' }, { op: 'read', media: 'a', checkpoint: 'a private publication publishes no bytes' },
    { op: 'upload', media: 'later', item: 'a', bytes: 'later kept fixture bytes' }, { op: 'read', media: 'later' }, { op: 'keep', item: 'a' }, { op: 'read', media: 'a' },
    { op: 'publish', item: 'a' }, { op: 'read', media: 'a' }, { op: 'read', media: 'later' },
  ] as Action[] })),
  { name: 'an inline image dropped before raising stays private', actions: [
    { op: 'create', item: 'a', text: 'Kept inline' }, { op: 'upload', media: 'a', item: 'a', inline: true },
    { op: 'edit', item: 'a', text: '', refs: ['a'] }, { op: 'keep', item: 'a' }, { op: 'edit', item: 'a', text: 'Raised without it' },
    { op: 'publish', item: 'a' }, { op: 'read', media: 'a', checkpoint: 'bytes only a private version showed stay private' },
  ] },
  { name: 'private bytes require live read authority, not merely a draft token', actions: [
    { op: 'upload', media: 'a' }, { op: 'mint', grant: 'read', scope: ['owner:read'] }, { op: 'mint', grant: 'draft', scope: ['owner:draft'] },
    { op: 'read', media: 'a', principal: 'read', cache: true }, { op: 'read', media: 'a', principal: 'draft' },
    { op: 'read', media: 'a', principal: 'read', cleartext: true, checkpoint: 'private bytes cannot be read over non-loopback cleartext transport' }, { op: 'read', media: 'a', principal: 'owner', cleartext: true, checkpoint: 'private bytes cannot be read over non-loopback cleartext transport' },
    { op: 'revoke', grant: 'read' }, { op: 'read', media: 'a', principal: 'read' },
  ] },
  // A clip is media like an image (row 190): its key ends .mp4, and publication releases it the same way.
  { name: 'a published clip is public whole and by range, and stays so after withdrawal', actions: [
    { op: 'create', item: 'a', text: 'Clip' }, { op: 'upload', media: 'a', item: 'a', inline: true, clip: true, bytes: CLIP }, { op: 'read', media: 'a', range: 'head' },
    { op: 'edit', item: 'a', text: '', refs: ['a'] }, { op: 'publish', item: 'a' },
    { op: 'read', media: 'a', bytes: true, checkpoint: 'a published clip is served' }, { op: 'read', media: 'a', range: 'head', bytes: true },
    { op: 'withdraw', item: 'a' }, { op: 'read', media: 'a', range: 'head', bytes: true },
  ] },
  // A poster is read at its own URL beside its clip, and answers exactly when the clip does (session 106).
  { name: 'a clip\'s poster has its clip\'s visibility and cache lifetime', actions: [
    { op: 'create', item: 'a', text: 'Clip with a poster' }, { op: 'upload', media: 'a', item: 'a', inline: true, clip: true, poster: true, bytes: CLIP },
    { op: 'read', media: 'a', poster: true, checkpoint: 'an unpublished clip\'s poster is not anonymous' },
    { op: 'read', media: 'a', poster: true, principal: 'owner', bytes: true, cache: true, checkpoint: 'the owner reads an unpublished poster, uncached' },
    { op: 'mint', grant: 'read', scope: ['owner:read'] }, { op: 'mint', grant: 'draft', scope: ['owner:draft'] },
    { op: 'read', media: 'a', poster: true, principal: 'read', bytes: true }, { op: 'read', media: 'a', poster: true, principal: 'draft' },
    { op: 'read', media: 'a', poster: true, principal: 'owner', cleartext: true },
    { op: 'edit', item: 'a', text: '', refs: ['a'] }, { op: 'publish', item: 'a' },
    { op: 'read', media: 'a', poster: true, bytes: true, cache: true, checkpoint: 'a published clip\'s poster is served and cached like it' },
    { op: 'read', media: 'a', cache: true }, { op: 'read', media: 'a', poster: true, range: 'head', bytes: true }, { op: 'read', media: 'a', poster: true, range: 'beyond', cache: true },
    { op: 'withdraw', item: 'a' }, { op: 'read', media: 'a', poster: true, bytes: true, checkpoint: 'a published poster keeps serving after withdrawal' },
    { op: 'upload', media: 'plain', item: 'a', inline: true, clip: true, bytes: CLIP + ' plain' }, { op: 'read', media: 'plain', poster: true, principal: 'owner', checkpoint: 'a clip without a poster has none' },
    // A poster is a JPEG (the upload contract), checked by its opening marker, every byte of it.
    { op: 'upload', media: 'no-soi', item: 'a', inline: true, clip: true, bytes: CLIP + ' no-soi', notJpeg: [0x00, 0xd8, 0xff, 0xe0], checkpoint: 'a poster opening 00 d8 ff is refused' },
    { op: 'upload', media: 'no-d8', item: 'a', inline: true, clip: true, bytes: CLIP + ' no-d8', notJpeg: [0xff, 0x00, 0xff, 0xe0], checkpoint: 'a poster opening ff 00 ff is refused' },
    { op: 'upload', media: 'no-ff', item: 'a', inline: true, clip: true, bytes: CLIP + ' no-ff', notJpeg: [0xff, 0xd8, 0x00, 0xe0], checkpoint: 'a poster opening ff d8 00 is refused' },
  ] },
  { name: 'media shown by two items survives both withdrawals', actions: [
    { op: 'create', item: 'owner', text: 'Owner of the bytes' }, { op: 'upload', media: 'a', item: 'owner', inline: true },
    { op: 'edit', item: 'owner', text: '', refs: ['a'] }, { op: 'publish', item: 'owner' },
    { op: 'create', item: 'borrower', text: 'Borrowed', refs: ['a'] }, { op: 'publish', item: 'borrower' },
    { op: 'withdraw', item: 'owner' }, { op: 'read', media: 'a' }, { op: 'withdraw', item: 'borrower' }, { op: 'read', media: 'a' },
  ] },
  // Only bytes a public version showed are cached for good: an attachment can still be
  // detached, and an avatar replaced, so bytes merely exposed are revalidated (serveMedia).
  { name: 'public cache lifetimes follow what public versions showed', actions: [
    { op: 'create', item: 'a', text: 'Cached media' }, { op: 'upload', media: 'a', item: 'a' }, { op: 'read', media: 'a', cache: true },
    { op: 'publish', item: 'a' }, { op: 'read', media: 'a', cache: true, checkpoint: 'shown bytes are cached for good' }, { op: 'read', media: 'a', range: 'beyond', cache: true },
    { op: 'upload', media: 'late', item: 'a', bytes: 'late fixture bytes' }, { op: 'read', media: 'late', cache: true, checkpoint: 'exposed bytes are revalidated' },
    { op: 'read', media: 'late', range: 'head', cache: true },
  ] },
  { name: 'only the file\'s own URL serves it', actions: [
    { op: 'create', item: 'a', text: 'Addressed media' }, { op: 'upload', media: 'a', item: 'a' }, { op: 'publish', item: 'a' },
    { op: 'read', media: 'a', bytes: true }, { op: 'read', media: 'a', url: 'legacy' }, { op: 'read', media: 'a', url: 'unknown' },
    { op: 'read', media: 'a', url: 'ext', checkpoint: 'another extension names no file' }, { op: 'read', media: 'a', url: 'digest', checkpoint: 'another digest names no file' },
    { op: 'read', media: 'a', principal: 'owner', url: 'digest' },
  ] },
  // A private item is unknown to a token without owner:private (studio#178 R10), and so is its media.
  { name: 'a private item\'s media needs owner:private from a token', actions: [
    { op: 'create', item: 'a', text: 'Notebook media' }, { op: 'upload', media: 'a', item: 'a' }, { op: 'keep', item: 'a' },
    { op: 'mint', grant: 'read', scope: ['owner:read'] }, { op: 'mint', grant: 'private', scope: ['owner:read', 'owner:private'] },
    { op: 'read', media: 'a', principal: 'read', checkpoint: 'owner:read alone does not see a private item\'s media' }, { op: 'read', media: 'a', principal: 'private', bytes: true },
    { op: 'read', media: 'a', principal: 'owner', bytes: true }, { op: 'publish', item: 'a' }, { op: 'read', media: 'a', principal: 'read', bytes: true },
  ] },
  // Bytes the store no longer holds are not found, whole or by range, public or private.
  { name: 'a file whose bytes are gone is not found', actions: [
    { op: 'create', item: 'a', text: 'Lost media' }, { op: 'upload', media: 'a', item: 'a' }, { op: 'upload', media: 'b', bytes: 'second fixture bytes' }, { op: 'publish', item: 'a' },
    { op: 'lose', media: 'a' }, { op: 'lose', media: 'b' }, { op: 'read', media: 'a', checkpoint: 'lost bytes are not found' }, { op: 'read', media: 'a', range: 'head' },
    { op: 'read', media: 'b', principal: 'owner', range: 'head' },
  ] },
  { name: 'choosing the avatar requires publish scope over REST and MCP', ownerFixture: 'oauth', actions: [
    { op: 'mint', grant: 'without', scope: ['owner:draft', 'owner:manage'] }, { op: 'mint', grant: 'with', scope: ['owner:draft', 'owner:manage', 'owner:publish'] },
    { op: 'upload', media: 'a', bytes: 'avatar fixture bytes', grant: 'without' }, { op: 'avatar', media: 'a', grant: 'without', checkpoint: 'draft+manage cannot publish bytes as the avatar' }, { op: 'read', media: 'a' },
    { op: 'setting', grant: 'without', title: 'Still manageable' }, { op: 'mint', grant: 'mcp', scope: ['owner:draft', 'owner:manage'], resource: 'mcp' },
    { op: 'avatar', media: 'a', grant: 'mcp', transport: 'mcp' }, { op: 'read', media: 'a' },
    { op: 'avatar', media: 'a', grant: 'with' }, { op: 'read', media: 'a', cache: true, checkpoint: 'an avatar is revalidated' }, { op: 'clear-avatar' },
  ] },
];
// This model-only state combines publication use from any item's historical
// snapshots into one monotone media flag: §5.4 makes later withdrawal irrelevant.
function model(history: History) {
  // kept: a private publication happened; private while never publicly published.
  const items = new Map<string, { ever: boolean; kept: boolean; refs: string[] }>();
  // shown: a public version showed the bytes (cached for good); lost: the store no longer holds them.
  const media = new Map<string, { public: boolean; shown: boolean; lost: boolean; bytes: string; item?: string; inline: boolean; poster: boolean }>();
  const grants = new Map<string, { scope: string[]; revoked: boolean }>();
  const expected: Observation[] = [];
  if (!history.ownerFixture) expected.push({ checkpoint: 'media owner login', value: 302 });
  history.actions.forEach((action, index) => {
    let value: unknown;
    switch (action.op) {
      case 'create': items.set(action.item, { ever: false, kept: false, refs: action.refs ?? [] }); value = 201; break;
      case 'upload': if (action.notJpeg) { value = 415; break; } media.set(action.media, { public: !!action.item && !action.inline && !!items.get(action.item)?.ever, shown: false, lost: false, bytes: action.bytes ?? bytes, item: action.item, inline: !!action.inline, poster: !!action.poster }); value = 201; break;
      case 'edit': items.get(action.item)!.refs = action.refs ?? []; value = 200; break;
      case 'publish': {
        const item = items.get(action.item)!; item.ever = true;
        for (const [key, file] of media) if ((file.item === action.item && !file.inline) || item.refs.includes(key)) file.public = file.shown = true;
        value = 200; break;
      }
      // A private publication is not a publication of bytes (owner ruling, 2026-11-22).
      case 'keep': items.get(action.item)!.kept = true; value = 200; break;
      case 'pin': case 'withdraw': case 'clear-avatar': value = 200; break;
      case 'lose': media.get(action.media)!.lost = true; return;
      case 'mint': grants.set(action.grant, { scope: action.scope, revoked: false }); value = 200; break;
      case 'revoke': grants.get(action.grant)!.revoked = true; value = 200; break;
      case 'avatar': {
        const grant = grants.get(action.grant)!;
        const allowed = !grant.revoked && grant.scope.includes('owner:manage') && grant.scope.includes('owner:publish');
        if (allowed) media.get(action.media)!.public = true;
        if (action.transport === 'mcp') return; // Original receiving witness checks the following public read.
        value = allowed ? 200 : 403; break;
      }
      case 'setting': value = grants.get(action.grant)!.scope.includes('owner:manage') ? 200 : 403; break;
      case 'read': {
        const file = media.get(action.media)!, grant = action.principal ? grants.get(action.principal) : undefined;
        const item = file.item ? items.get(file.item) : undefined;
        // A token sees a private item's media only with owner:private; the owner's cookie always does.
        const hidden = !!grant && !!item && item.kept && !item.ever && !grant.scope.includes('owner:private');
        const privateAccess = !action.cleartext && (action.principal === 'owner' || !!grant && !grant.revoked && grant.scope.includes('owner:read') && !hidden);
        // A poster is its clip's: the same readers, the clip's lifetime; a clip without one has none.
        // The poster's bytes are its own, so losing the clip's says nothing of them.
        const held = action.poster ? file.poster : !file.lost;
        const allowed = !action.url && held && (file.public || privateAccess);
        // RFC 9110 §14 for a range the reader may have: the first bytes (206), or 416 past the end.
        // Without authority a range changes nothing: 404, the same answer as a whole read.
        const status = !allowed ? 404 : action.range === 'head' ? 206 : action.range === 'beyond' ? 416 : 200;
        const shown = action.poster ? asRead(action.range === 'head' ? POSTER.subarray(0, RANGE_HEAD) : POSTER) : action.range === 'head' ? file.bytes.slice(0, RANGE_HEAD) : file.bytes;
        // A refusal and a 416 are never cached; private bytes are no-store; public ones cached for good only once shown.
        const cache = !allowed || !file.public || status === 416 ? 'no-store' : file.shown ? IMMUTABLE : REVALIDATE;
        value = { status, ...(action.bytes ? { bytes: allowed ? shown : undefined } : {}), ...(action.cache ? { cache } : {}) }; break;
      }
    }
    expected.push({ checkpoint: action.checkpoint ?? `media action ${index}: ${action.op}`, value });
  });
  return expected;
}
async function driver(history: History, observe: (checkpoint: string, value: unknown) => void) {
  await withOracleStorage(async () => {
    const app = makeApp('/blyg'), origin = 'https://media-review.example.test';
    const receive = async (path: string, init: RequestInit = {}, cleartext = false) => {
      const ctx = createExecutionContext();
      const response = await app.fetch(new Request((cleartext ? origin.replace('https:', 'http:') : origin) + path, init), env, ctx);
      await waitOnExecutionContext(ctx); return response;
    };
    const oauth = history.ownerFixture ? await (await import('./oauth-flow-driver.ts')).flow() : undefined;
    let cookie = oauth?.owner;
    if (!cookie) {
      const login = await receive('/blyg/studio/login', { method: 'POST', headers: { 'CF-Connecting-IP': 'fd00:' + crypto.randomUUID().replaceAll('-', '').match(/.{4}/g)!.slice(0, 7).join(':') }, body: new URLSearchParams({ password: env.OWNER_PASSWORD }) });
      observe('media owner login', login.status);
      const header = login.headers.get('set-cookie'); if (!header) throw new Error('Media fixture login supplied no owner cookie'); cookie = header.split(';')[0];
    }
    const request = oauth ? oauth.request : receive;
    const itemIds = new Map<string, string>(), files = new Map<string, { id: string; url: string }>(), grants = new Map<string, { id: string; token: string }>();
    const media = new Map<string, string>(); // the bytes each upload sent, for a range past their end
    const auth = (grant?: string): Record<string, string> => grant ? { Authorization: 'Bearer ' + grants.get(grant)!.token } : { cookie: cookie! };
    const owner = async (path: string, method = 'GET', body?: unknown, grant?: string) => {
      body = await testRevisionBody(method, path, body);
      return request(path, { method, headers: { ...auth(grant), 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    };
    // The file's own path is /blyg/media/{id}/{sha256}.{ext}; each other form changes one part of it.
    const spell = (path: string, form?: UrlForm) => {
      // A clip with a poster is stored as {sha256}.p.{ext}; the forms below keep the marker.
      const [, id, mark, ext] = /^\/blyg\/media\/([^/]+)\/([a-f0-9]{64}(?:\.p)?)\.(\w+)$/.exec(path)!, digest = mark;
      return !form ? path : form === 'legacy' ? `/blyg/media/${id}.${ext}` : form === 'unknown' ? `/blyg/media/${'z'.repeat(26)}/${digest}.${ext}` : form === 'ext' ? `/blyg/media/${id}/${digest}.gif` : `/blyg/media/${id}/${'0'.repeat(64)}.${ext}`;
    };
    const content = (text: string, refs?: string[]) => [text, ...(refs ?? []).map(key => `![image](${files.get(key)!.url})`)].filter(Boolean).join(' ');
    for (let index = 0; index < history.actions.length; index++) {
      const action = history.actions[index]; let value: unknown;
      switch (action.op) {
        case 'create': { const response = await owner('/blyg/api/items', 'POST', { contentMd: content(action.text, action.refs) }); value = response.status; itemIds.set(action.item, (await response.json() as { id: string }).id); break; }
        case 'upload': {
          media.set(action.media, action.bytes ?? bytes);
          const form = new FormData(); form.set('file', new File([action.bytes ?? bytes], action.clip ? 'clip.mp4' : action.grant ? 'avatar.png' : 'private.png', { type: action.clip ? 'video/mp4' : 'image/png' }));
          if (action.poster) form.set('poster', new File([POSTER], 'poster.jpg', { type: 'image/jpeg' }));
          if (action.notJpeg) form.set('poster', new File([new Uint8Array(action.notJpeg)], 'poster.jpg', { type: 'image/jpeg' }));
          if (action.item) { const id = itemIds.get(action.item)!; form.set('itemId', id); form.set('expectedRevision', String(await testItemRevision(id))); }
          if (action.inline) form.set('inline', 'true');
          const response = await request('/blyg/api/media', { method: 'POST', headers: auth(action.grant), body: form }); value = response.status; files.set(action.media, await response.json() as { id: string; url: string }); break;
        }
        case 'edit': value = (await owner('/blyg/api/items/' + itemIds.get(action.item), 'PATCH', { contentMd: content(action.text, action.refs) })).status; break;
        case 'publish': case 'withdraw': value = (await owner('/blyg/api/items/' + itemIds.get(action.item) + '/' + action.op, 'POST', action.op === 'withdraw' ? {} : undefined)).status; break;
        case 'keep': value = (await owner('/blyg/api/items/' + itemIds.get(action.item) + '/publish', 'POST', { visibility: 'private' })).status; break;
        case 'pin': value = (await owner('/blyg/api/items/' + itemIds.get(action.item) + '/versions/1/pin', 'PUT')).status; break;
        case 'mint': { const response = await owner('/blyg/api/authorizations', 'POST', { name: 'Media ' + action.grant, scope: action.scope, resource: action.resource ?? 'api' }); value = response.status; const body = await response.json() as { authorization: { id: string }; accessToken: string }; grants.set(action.grant, { id: body.authorization.id, token: body.accessToken }); break; }
        case 'revoke': value = (await owner('/blyg/api/authorizations/' + grants.get(action.grant)!.id, 'DELETE')).status; break;
        case 'avatar': {
          if (action.transport === 'mcp') {
            const response = await request('/blyg/studio/mcp', { method: 'POST', headers: { ...auth(action.grant), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'updateSettings' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'updateSettings', arguments: { body: { avatarMediaId: files.get(action.media)!.id } }, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } } }) });
            await response.json(); continue;
          }
          value = (await owner('/blyg/api/settings', 'PATCH', { avatarMediaId: files.get(action.media)!.id }, action.grant)).status; break;
        }
        case 'setting': value = (await owner('/blyg/api/settings', 'PATCH', { siteTitle: action.title }, action.grant)).status; break;
        case 'clear-avatar': value = (await owner('/blyg/api/settings', 'PATCH', { avatarMediaId: '' })).status; break;
        // The store losing the bytes is a fault, not an action of the owner: no observation.
        case 'lose': await env.MEDIA.delete(new URL(files.get(action.media)!.url).pathname.replace(/^\/blyg\//, '')); continue;
        case 'read': {
          const size = action.poster ? POSTER.length : new TextEncoder().encode(media.get(action.media) ?? bytes).length;
          const range: Record<string, string> = action.range === 'head' ? { Range: `bytes=0-${RANGE_HEAD - 1}` } : action.range === 'beyond' ? { Range: `bytes=${size}-` } : {};
          // The poster's URL is the clip's with .jpg for its extension, whatever the clip was stored as.
          const own = new URL(files.get(action.media)!.url).pathname, path = action.poster ? own.replace(/(?:\.p)?\.mp4$/, '.p.jpg') : own;
          const response = await receive(spell(path, action.url), { headers: { ...(action.principal ? auth(action.principal === 'owner' ? undefined : action.principal) : {}), ...range } }, !!action.cleartext);
          value = { status: response.status, ...(action.bytes ? { bytes: new TextDecoder().decode(await response.arrayBuffer()) } : {}), ...(action.cache ? { cache: response.headers.get('cache-control') } : {}) }; break;
        }
      }
      observe(action.checkpoint ?? `media action ${index}: ${action.op}`, value);
    }
  });
  observe('media lifecycle completed', true);
}
oracleProperty({
  id: 'media-visibility-security', owns: ['src/media-retention.ts', 'src/owner-api.ts#createOwnerApi', 'src/index.ts#serveMedia', 'src/operation-policy.ts#resolve'],
  law: { statement: 'For every enumerated media lifecycle, public publication makes used bytes public permanently and private publication never does; private reads require live HTTPS read authority (owner:private too for a private item\'s media) and no-store; public bytes are cached immutably only once a public version showed them; only the file\'s own URL serves it, or, for a clip uploaded with a poster, the poster\'s URL beside it with exactly the clip\'s readers and cache lifetime, a 416 is never cached, and bytes the store no longer holds are not found; a poster that is not a JPEG is refused; avatar selection requires manage plus publish across REST and MCP.', authority: 'Owner media-privacy ruling; decision by Venkat Rao (GitHub vgururao), 2026-11-22: media used only by private versions stays private; decision by Venkat Rao (GitHub vgururao), 2026-12-20: missing bytes are not found; decision by Venkat Rao (GitHub vgururao), 2026-12-21: a clip\'s poster beside it, served to exactly its readers with its cache lifetime, a poster is a JPEG (the uploadMedia contract), and a 416 carries no-store; studio#178 R10 (a private item is unknown without owner:private); protocol §§5.4 and 9; docs/client-access.md scope contract; docs/auth-security-oracles.md media receiving witnesses.', limits: 'All original named lifecycle, private publication, attachment/inline, private credential, transport and avatar histories in local D1/R2. No public-cache recall or production ingress claim.' },
  histories, label: history => history.name, model, driver,
  check: (_history, trace, expected) => {
    const actual = trace.filter(entry => entry.checkpoint !== 'media lifecycle completed');
    for (let index = 0; index < actual.length; index++) { const mismatch = differs(actual[index].checkpoint, 'media publication authority', actual[index], expected[index]); if (mismatch) return mismatch; }
    return trace.some(entry => entry.checkpoint === 'media lifecycle completed') ? differs('media lifecycle completion', 'media publication authority', actual.length, expected.length) ?? pass : pass;
  },
  calibrations: [
    { name: 'an unpublished clip\'s poster served anonymously', law: 'media publication authority', history: { enumerated: 12 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'an unpublished clip\'s poster is not anonymous' ? { ...entry, value: { status: 200 } } : entry) },
    { name: 'unattached bytes become public', law: 'media publication authority', history: { enumerated: 0 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'draft bytes are not anonymous publications' ? { ...entry, value: { status: 200 } } : entry) },
    // The range is judged before the authority: an anonymous reader learns the private file exists.
    { name: 'an unauthorized range past the end answers 416', law: 'media publication authority', history: { enumerated: 1 }, corrupt: trace => trace.map(entry => entry.checkpoint === 'media action 2: read' ? { ...entry, value: { status: 416 } } : entry) },
  ],
});
