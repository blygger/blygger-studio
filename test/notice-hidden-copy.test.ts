// The standard notice and a working copy the caller cannot see (Kyle Mathews's
// review of #228, finding 1). A delegate without owner:private reads a thread
// whose working copy drew on a private item as its public version, so a notice
// built from what it reads would replace words it never saw. The notice must be
// refused before anything is written.
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { createOwnerApi } from "../src/owner-api.ts";

const ALL = ["owner:read", "owner:private", "owner:draft", "owner:publish", "owner:editorial", "owner:manage"];

async function receive(app: Hono<any>, method: string, path: string, body?: unknown) {
  const ctx = createExecutionContext();
  const response = await app.fetch(
    new Request("https://notice.example.test/api" + path, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }),
    { ...env, API_READ_LIMIT: "10000", API_WRITE_LIMIT: "10000", API_DELEGATED_READ_LIMIT: "10000", API_DELEGATED_WRITE_LIMIT: "10000" },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return { status: response.status, json: await response.json<any>() };
}
const as = (scope: string[]) => new Hono().route("/api", createOwnerApi({ scope, clientId: "notice-test", userId: "owner" }));

it("refuses a notice from a caller who cannot see the hidden working copy, and writes nothing", async () => {
  const owner = as(ALL);
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await receive(owner, method, path, body);
    expect(res.status, `${method} ${path}: ${JSON.stringify(res.json)}`).toBeLessThan(300);
    return res.json;
  };
  const revision = async (id: string) => (await env.DB.prepare("SELECT revision FROM items WHERE id = ?").bind(id).first<{ revision: number }>())!.revision;
  const act = async (id: string, verb: "publish" | "withdraw") => call("POST", `/items/${id}/${verb}`, { expectedRevision: await revision(id) });
  const source = (await call("POST", "/items", { contentMd: "A source to quote." })).id as string;
  await act(source, "publish");
  const thread = (await call("POST", "/items", { kind: "thread", contentMd: `![[${source}]]\n\nMy words.` })).id as string;
  await act(thread, "publish");
  await act(source, "withdraw");
  // The owner's working copy now holds words drawn from a private item: hidden from a delegate without owner:private.
  const hidden = `![[${source}]]\n\nMy words, and a private note.`;
  await env.DB.prepare("UPDATE items SET content_md = ?, private_taint = 1, dirty = 1, revision = revision + 1 WHERE id = ?").bind(hidden, thread).run();
  const before = (await env.DB.prepare("SELECT content_md, revision, version FROM items WHERE id = ?").bind(thread).first<{ content_md: string; revision: number; version: number }>())!;

  const delegate = as(["owner:read", "owner:draft", "owner:publish", "owner:editorial"]);
  const res = await receive(delegate, "POST", "/editorial-queue/actions", { action: "notice", threads: [thread] });
  expect(res.status).toBe(200);
  expect(res.json.results).toHaveLength(1);
  expect(res.json.results[0]).toMatchObject({ thread, ok: false });
  expect(res.json.results[0].error).toMatch(/private edits/);

  const after = (await env.DB.prepare("SELECT content_md, revision, version FROM items WHERE id = ?").bind(thread).first<{ content_md: string; revision: number; version: number }>())!;
  expect(after).toEqual(before);

  // The owner, who sees the working copy, is refused for it as unpublished edits, not for privacy.
  const own = await receive(owner, "POST", "/editorial-queue/actions", { action: "notice", threads: [thread] });
  expect(own.json.results[0].error).toMatch(/unpublished edits/);
});
