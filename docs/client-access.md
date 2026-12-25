# Client access

This branch adds owner-approved OAuth grants and manual tokens. Studio keeps its owner login. The owner password belongs only on the Studio login page; client tools use bearer tokens.

## Manual tokens

Open **More → Client access** in Studio. Enter a client name, choose REST API or MCP, select its permissions, and create a token. Copy the token from the dialog before closing it. It expires after 30 days and has no refresh token. Mint a replacement when needed.

The REST API is at `{mount}/api`, such as `https://example.com/blyg/api`. MCP is at `{mount}/studio/mcp`, such as `https://example.com/blyg/studio/mcp`. A token is bound to the selected resource: an MCP token cannot call REST, and a REST token cannot connect to MCP.

| Scope | Allows |
| --- | --- |
| `owner:read` | Private reads: drafts, reading material, media, settings, and history |
| `owner:draft` | Creating, editing, restoring and deleting drafts, media uploads, preview, and configured AI generation |
| `owner:publish` | Publication, withdrawal, refresh, permanent pins, public response display, and media deletion |
| `owner:manage` | Settings, subscriptions, signals, collections and response moderation, including their public effects |
| `reading:state` | Marking reading entries read or unread (read state is private, reversible bookkeeping) |
| `owner:private` | The notebook: private items and their private versions, and working copies whose generated text drew on one. `owner:read` does not imply it |
| `owner:editorial` | The editorial queue: reading the flags and blocked threads that quote refresh leaves for a person or agent, dismissing entries, and marking blocked threads for editing (0.78.0). It publishes nothing: an agent that rewrites a flagged thread also needs `owner:draft`, and `owner:publish` to republish it itself |

**Hidden is not gone.** A token without `owner:private` does not see private items at all: they are left out of every list, search and count, and every operation that names one answers exactly as for an id that does not exist. A draft whose generated text drew on a private item is hidden the same way. A public item with such pending changes stays visible, as its latest public version: its working copy is what is hidden. A client that syncs must not treat an item's absence as its deletion unless its token holds `owner:private`. `GET /capabilities` lists the token's granted scopes in `scopes`; check it before pruning. Tokens minted before contract 7.0.0 lack the scope and must be granted it again.

Hiding covers content, not change signals. Revisions, ETags, `dirty` and cursor expiry can move when the owner edits a hidden item, so a client without `owner:private` can learn that something changed, never what.

**Generation provenance is the server's.** `provenance` is no longer accepted on item create or edit (contract 7.0.0). The studio records it when it generates, and marks text drawn from a private item, which then publishes only privately. Text generated elsewhere is marked in the text: `[TK]impyrt=…[/TK]`, or `[TK]impyrt model-name=…[/TK]`.

**Naming what generated-elsewhere text drew on** (decision #125, studio#211, since 0.83.0). An `impyrt` scope names its sources in its instruction slot, after the keyword and an optional model: `[TK]impyrt model ![[id]] [a page](https://…)=text[/TK]`, or the same before `[=]`. A source is an item directive, with or without a label, or a markdown link to an http(s) page. The `=` after the last source ends the slot, so an `=` in a label or an address is part of the source. On every create or edit, the server resolves the names by §10.2's order and records exactly those that resolved, as `{id, version, origin?, cited?}` for an item or `{url, cited}` for a page, which is recorded as named and never fetched. A name keeps the version it was first recorded at; a new name resolves at its current version, and a removed name is dropped. A caller with private access may name one of its own private items: the record and the item take the private mark, and the item then publishes only privately. For any other caller that name resolves to nothing. A name that resolves to nothing does not block the save: the response's `unresolvedSources` lists it, by id or address, with no reason, so a missing item and a hidden one look the same. Publishing discloses the recorded sources in that scope's `generated[]` entry and sends one `source` mention to each remote source's blyg. Nothing a client sends can add to the record, change it or remove from it; only the names in its text can. The record follows the server's copy of the text, so a client whose local copy has drifted from the server's loses only the disclosures the server cannot see.

Scopes do not imply each other. Choose each permission the client needs. Uploading media attached to an item that has been published requires both drafting and publishing permission, including after withdrawal. Draft-only clients can upload unattached media or attach it to a never-published draft. Editing an item's `responses` field requires both drafting and publishing permission because the public page changes immediately. Choosing the avatar (`avatarMediaId`) requires both managing and publishing permission for the same reason.

## JavaScript clients

Use the release SDK in browsers and Node.js. Configure the generated client's native Bearer scheme:

```js
import { BlyggerApi, createBlyggerClient, unwrap } from '@blygger/sdk';

const client = createBlyggerClient({
  baseUrl: 'https://example.com/blyg/api',
  auth: scheme => scheme.scheme === 'bearer' ? accessToken : undefined,
});
const items = await unwrap(BlyggerApi.listItems({ client }));
```

Load `accessToken` from the client's credential store. Do not put it in browser source or a URL. Browser bearer requests support CORS. Owner-cookie requests remain same-origin; Studio does not expose credential-management operations to bearer clients.

A Studio browser uses its HttpOnly cookie through `credentials: 'same-origin'` without an `auth` option. A Node owner client can pass its complete session cookie in `headers.Cookie`. A plain `auth` string is unsuitable for owner sessions now that the contract has both cookie and Bearer schemes.

## Revocation and password reset

Studio lists each grant, its permissions, resource and when it ends if it goes unused. Revoke one authorization to disable its access and refresh credentials, or choose revoke-all. Revoke-all leaves your Studio session active. Revoking one OAuth grant also removes remembered consent for that client. Existing sibling access grants remain valid; a new grant requires a fresh owner decision.

Changing `OWNER_PASSWORD` invalidates existing Studio sessions and preserves delegated access and refresh credentials. Existing permissions and grant ends stay unchanged. Log in again and open **More → Client access** to review the surviving grants. Choose revoke-all when you want to remove their access. Changing `COOKIE_SECRET` invalidates both owner sessions and delegated grants. Set secrets through Wrangler's interactive prompts; do not place them in committed config.

## OAuth and MCP status

OAuth uses S256 PKCE, explicit owner consent, one-hour access tokens and rotating refresh credentials. An OAuth grant has no fixed end. It lasts while its client keeps refreshing it, and ends after 90 days without a refresh, on revoke or revoke-all, or when `COOKIE_SECRET` changes. Each refresh moves the grant's listed end to 90 days later. A grant without `offline_access` has no refresh token, so it ends with its one-hour access token. A refresh may ask for a narrower scope, but it must keep `offline_access`: a refresh that drops it is refused with `invalid_scope`, and its refresh token keeps working. An access token works for its whole hour while its grant is live, even if the Studio sign-in it was issued during ends in that hour. Token introspection and UserInfo still report such a token inactive once that sign-in has ended. Resource metadata, login, consent, registration, tokens and MCP are under the Studio mount.

Authorization requests that omit `resource` default to `{mount}/studio/mcp`. The login continuation and consent page include that resource, and the resulting access and refresh credentials cannot gain REST API access. REST OAuth clients must request `resource=https://example.com/blyg/api` explicitly. Token requests may omit `resource` to retain the audience approved at authorization.

Better Auth and its OAuth Provider supply native OIDC discovery at `{mount}/studio/auth/.well-known/openid-configuration`. The official MCP client has completed discovery, owner consent and tool calls through the Worker at root, `/blyg` and `/nested/blyg` mounts. Protected-resource challenges point to mounted metadata at `{mount}/studio/auth/resources/mcp`. No host-root discovery route is exposed.

This mount-only profile does not meet RFC 9728's host-root protected-resource metadata publication rule. The explicit challenge works with the tested client; that result does not establish full RFC 9728 conformance or compatibility with every client. See [the source survey](auth-security-survey.md) and [the protocol boundaries](oauth-implementation-hardening.md).

REST and MCP use the same domain operations and Zod definitions. Tools require the operation's permissions; a denied call returns an HTTP 403 scope challenge. The tool list shows permitted operations. `uploadMedia` accepts `body.file` with `filename`, `contentType` and `dataBase64`, plus the REST metadata fields. Its adapter supplies decoded media bytes to the shared operation runner. The same image types and 5 MiB raw-file limit apply; the encoded MCP request must fit within 8 MiB.

For generated text, MCP tools follow the same rule as REST: provenance is the server's (contract 7.0.0), recorded when the studio generates; text generated elsewhere is marked with `[TK]impyrt=…[/TK]` and may name its sources there, as above. Publication strips TK authoring syntax and emits the provenance in the public item. See [the oracle coverage record](auth-oracles.md) for verified behavior and open boundaries.

### Cloudflare MCP Portals

Enter the full MCP URL, such as `https://example.com/blyg/studio/mcp`. For manual OAuth credentials, register the callback displayed by Cloudflare, currently `https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback`, through `{mount}/studio/auth/oauth2/register`. Request `client_secret_basic`, `authorization_code` and `refresh_token`, and the scopes you need. Use the returned client ID and secret in the portal.

If discovery fails, enter `{mount}/studio/auth/oauth2/authorize` and `{mount}/studio/auth/oauth2/token` as the authorization and token endpoints. The issuer is `{mount}/studio/auth`; the optional revocation endpoint is `{mount}/studio/auth/oauth2/revoke`. These are absolute URLs on the blyg's host. Do not replace the MCP URL with the site homepage or issuer URL.

Cloudflare supports manual endpoint configuration and Streamable HTTP. Local tests cover the report's registration fields, omitted resource indicators, Basic token exchange, refresh and MCP calls at root and nested mounts. They also cover the 2025 Streamable HTTP handshakes. These checks do not establish successful registration in a live portal. See [the issue 54 investigation](issue-54-cloudflare-mcp.md) and [Cloudflare's setup guide](https://developers.cloudflare.com/cloudflare-one/access-controls/ai-controls/mcp-portals/).

CI also runs pinned MCP Inspector and selected OpenID Foundation checks against disposable root and mounted Workers. See [external OAuth checks](oauth-interop.md) for their coverage, the original-bug comparison and the corrected browser-fixture finding.

## Installation

Apply D1 migrations `0021_oauth.sql` and `0022_security_budgets.sql` and enable `nodejs_compat` before deploying this branch. Source installs use `npm run upgrade`; Worker archives use the release's D1 migration instructions. OAuth records use the existing DB binding, so no KV namespace or new deployment secret is needed.

Resetting the owner password or cookie secret also invalidates owner login cookies. Log in again after either change. Rate limits use shared D1 counters and the Cloudflare client address; see [deployment boundaries](auth-deployment-hardening.md) for the ingress and rollout checks.

## Upgrade compatibility

Upgrading to 0.28.0 invalidates owner cookies from earlier releases. Log in again in Studio and refresh the cookies used by owner tools. SDK 0.2.0 changes owner credential configuration: replace a plain `auth` session string with `headers.Cookie` in Node.js or the cookie scheme callback shown in the SDK README. Browser Studio sessions use their HttpOnly cookie without an `auth` option.

Upgrading past studio#245 needs D1 migration `0075_oauth_grant_idle.sql`. An OAuth grant approved before it keeps working: its current refresh token keeps the 30-day lifetime it was issued with, and its next refresh joins the 90-day idle window, even past the grant's old 30-day deadline. The migration lists each such grant until its newest refresh token lapses, so Client access shows every grant that can still be renewed. A client that refreshes on the old code between the migration and the deploy writes its old deadline back; its next refresh after the deploy corrects it.

Protected Studio and API routes refuse plain HTTP outside loopback. For LAN testing from a phone, use an HTTPS tunnel or an HTTPS development proxy. Configure HTTPS at the ingress before deploying; the Worker refuses cleartext auth requests rather than redirecting credentials that have already arrived over HTTP.

## Mounted REST cutover

Update SDK base URLs to the full API URL advertised by capabilities or OpenAPI. Generated operation paths are relative to that URL. The two-release host-root `/api` compatibility period announced in 0.49.12 has ended. Mounted nodes return 404 at that address and reject REST grants with the former `{origin}/api` audience. Obtain new consent for `{mount}/api`; refreshing a former grant cannot change its audience. MCP URLs and audiences stay the same. Root deployments retain `/api`.
