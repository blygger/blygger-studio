# Blygger SDK

JavaScript and TypeScript client for the private Studio API, generated with
Hey API. It runs in browsers, Node.js 22.24.0+, and Cloudflare Workers using native
Fetch, File, and Blob APIs. No Node stream shim or framework is required.

Download `blygger-sdk-SDK_VERSION.tgz` from a
[Studio release](https://github.com/blygger/blygger-studio/releases), check its
digest against `SHA256SUMS`, and install it with
`npm install ./blygger-sdk-SDK_VERSION.tgz`. Choose the SDK shipped with your
Worker release; `release.json` records both versions. Downloads are on GitHub,
not the npm registry.

## Browser use

Sign into `{mount}/studio` first. Create a client for its full `{mount}/api` URL; the browser sends
its HttpOnly session cookie automatically. The SDK does not create a login
session. Delegated apps use resource-bound bearer tokens or OAuth.

```js
import { BlyggerApi, createBlyggerClient, unwrap } from "@blygger/sdk";

const client = createBlyggerClient({ baseUrl: new URL("/blyg/api", window.location.origin).href });
const draft = await unwrap(BlyggerApi.createItem({
  client, body: { contentMd: "Hello", kind: "fragment" },
}));
await unwrap(BlyggerApi.publishItem({ client, path: { id: draft.id }, body: { expectedRevision: draft.revision } }));
const reading = await unwrap(BlyggerApi.listReading({ client, query: { limit: 25 } }));
```

## Node and Worker use

Create a separate client for each server request or owner so credentials stay
isolated. Node Fetch does not manage browser sessions: supply an existing owner
session cookie in `headers`. To use `auth` for an owner session, supply a callback that returns the raw cookie value only when `scheme.in === "cookie"`; a plain string now also configures Bearer authentication. A custom `fetch` transport is also supported.
Never embed server credentials in browser code.

```js
import { BlyggerApi, createBlyggerClient } from "@blygger/sdk";

const client = createBlyggerClient({
  baseUrl: "https://blyg.example.com/api",
  headers: { Cookie: ownerSessionCookie }, // received through your login/session flow
});
const { data, error, response } = await BlyggerApi.listReading({ client });
if (error) throw new Error(`Reading failed: ${response?.status}`);
```

Upload with `body: { file: new File([...], "image.png", { type: "image/png" }) }`.
Node callers can use a Blob from `node:fs`'s `openAsBlob()` with native FormData
handling. Filesystem streams are not accepted. Requests take a standard `signal`
for cancellation. Ordinary API calls do not retry automatically.

## Conditional reads

Opt in with `createBlyggerClient({ baseUrl, conditionalReads: true })` to
revalidate resource GETs with ETags. The absolute `baseUrl` is required.
The client validates JSON with the generated wire schema before retaining a
body and validator together. A `304` reuses that validated body and appears to
SDK methods as a successful `200`; ordinary clients expose raw HTTP responses.
An explicit `If-None-Match` header also keeps raw HTTP behavior.

Validators are opaque strings. Send them back unchanged. `conditionalReads`
is an optional convenience. Any HTTP client can use resource GETs and
`If-None-Match` directly.

Cache entries belong to one client and include the exact URL, request headers,
and Fetch context. Keep separate clients for separate owners or server requests.
Failed reads and cancelled reads cannot replace entries. Writes prevent reads
started before their completion from installing old data. Reads still contact
the resource on every acquisition; Studio no longer preflights `/changes`.
Eligible calls with an already-aborted signal reject with its original reason
before transport. Each client retains at most 500 reusable representations;
accepting an entry refreshes its eviction order. Overlapping readers retain the
newest accepted answer until they settle, even if that entry is evicted.

A superseded attempt produces `ReadSupersededError`, an `AbortError`.
Generated methods expose it in `error`; `unwrap()` throws it. The SDK does not
retry it. Studio uses this distinct error type to reacquire still-active reads,
while preserving explicit cancellation and other failures.

For `/read-batch`, each child may supply `ifNoneMatch`. A matching child has
`status: 304`, `body: null`, and its `ETag` in `headers`. Other children retain
their independent status, body, and headers. An outer `200` does not mean every
child succeeded.

## Cursor pages

Collection methods return `{ items, page: { limit, nextCursor } }`. Pass
`page.nextCursor` as `query.cursor` with the same filters; null ends the walk.
Old offset inputs and the imported-feed `next` field have been removed.

```js
let cursor;
do {
  const page = await unwrap(BlyggerApi.listItems({ client, query: { cursor, limit: 100 } }));
  for (const item of page.items) console.log(item.id);
  cursor = page.page.nextCursor ?? undefined;
} while (cursor);
```

A relevant mutation returns409 with `code: "cursor-expired"`. Discard the
incomplete acquisition and restart without a cursor. Preserve ordinary abort
errors. Cursors are opaque and bound to their collection, filters, order and
change generation; they are not bookmarks or credentials.

Use `listItemVersions` for history, `listHopperMemberships` for membership rows,
and `getItemSummary`, `getReadingSummary`, `getSignalSummary` or
`getMentionSummary` for counts. `listMentionGroups` pages inbound target groups;
`listMentions` accepts `targetItemId` to page the receipts of one inbound group.
`getItem` returns current detail and its published version; `getHopper` returns
metadata and totals. Neither returns the whole historical/member collection.
See [API paging](../docs/api.md#read-and-poll) for limits and orders.

## Conditional item writes

Creation returns the first private `revision`. Every item command carries
`body.expectedRevision` from the snapshot it changes. Successful commands return
the resulting revision. Attached media uploads and deletes use the owning item’s
revision too. Unattached media operations have no item revision.

A stale command returns HTTP409 with `code: "revision-conflict"`. Reload and let
the owner reconcile their changes. Do not fetch a new revision to retry old text
silently. A publication version, content hash, and HTTP validator are separate
values and cannot replace the item revision. A lost mutation response does not
make a blind retry safe.

## Results and errors

Generated methods return typed `{ data, error, request, response }` fields.
`response.status` exposes HTTP status when a response exists; network failures
can have no response. `unwrap()` is an optional throwing interface: it returns
successful data, throws `BlyggerApiError` with `statusCode` and `body` for HTTP
failures, and preserves network/abort errors.

## Generation

Edit `src/contract/` at the repository root, then run `npm run sdk:generate` with
Node 22.24.0+. The exact generator version is pinned in the root package and
lockfile and recorded in `generation.json`. Generation reads the checked-in
`openapi.json` without overlays, auth removal, or generated-file patches. CI
checks drift.

`npm run build` bundles the package and declarations for browser and server
JavaScript. `npm pack ./sdk` creates the installable archive.

## Generated schemas

The same OpenAPI input also generates Zod 4 validators. Import them from the
SDK's schema export when you need runtime validation or TanStack DB row types:

```js
import { zItem } from '@blygger/sdk/schemas';

const item = zItem.parse(data);
```

Reusable definitions use names such as `zItem` and `zSubscription`. Endpoint
schemas include `zGetItemResponse` and `zListItemsResponse`. Generate these
files through `npm run sdk:generate`; do not edit them by hand. CI checks drift.
The schema export uses the SDK's Zod dependency, while the existing HTTP client
bundles remain self-contained.

## Bearer tokens

Create a resource-bound token in Studio's access page. For REST, select the API resource and the scopes your tool needs. Tokens work in browsers and Node:

```js
const client = createBlyggerClient({
  baseUrl: 'https://example.com/blyg/api',
  auth: scheme => scheme.scheme === 'bearer' ? accessToken : undefined,
});
```

Browser bearer requests support CORS. Tokens expire and can be revoked; load them from your credential store. See [client access](https://github.com/blygger/blygger-studio/blob/main/docs/client-access.md) for scopes, revocation and the OAuth/MCP implementation status.

The base URL includes the API path. Use `/api` on root nodes and the advertised `{mount}/api` on mounted nodes. OpenAPI operation paths are relative to that base. Old host-root REST credentials on mounted nodes require replacement or new consent; refresh cannot retarget them. MCP credentials keep their audience.
