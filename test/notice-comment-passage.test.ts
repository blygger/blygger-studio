// The standard notice and a comment to self inside a quote (independent review
// of #228). Publish removes comments before it resolves anything, so a note
// between a directive and its passage leaves the passage attached. The notice
// must read the quote the same way: replacing only the directive left the
// withdrawn source's words published as the author's own blockquote.
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { createOwnerApi } from "../src/owner-api.ts";

const ALL = ["owner:read", "owner:private", "owner:draft", "owner:publish", "owner:editorial", "owner:manage"];
const SECRET = "The secret source sentence.";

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

it("replaces the passage a note to self sits inside, keeps the note, and publishes none of the source's words", async () => {
  const owner = new Hono().route("/api", createOwnerApi({ scope: ALL, clientId: "notice-test", userId: "owner" }));
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await receive(owner, method, path, body);
    expect(res.status, `${method} ${path}: ${JSON.stringify(res.json)}`).toBeLessThan(300);
    return res.json;
  };
  const revision = async (id: string) => (await env.DB.prepare("SELECT revision FROM items WHERE id = ?").bind(id).first<{ revision: number }>())!.revision;
  const act = async (id: string, verb: "publish" | "withdraw") => call("POST", `/items/${id}/${verb}`, { expectedRevision: await revision(id) });
  const source = (await call("POST", "/items", { contentMd: `${SECRET} And more of it.` })).id as string;
  await act(source, "publish");
  const thread = (await call("POST", "/items", { kind: "thread", contentMd: `![[${source}]]\n/* why I quote this */\n> ${SECRET}\n\nMy words.` })).id as string;
  await act(thread, "publish");
  const quoted = await env.DB.prepare("SELECT * FROM versions WHERE item_id = ? ORDER BY version DESC LIMIT 1").bind(thread).first();
  expect(JSON.stringify(quoted), "the passage is attached at publish").toContain(SECRET);
  await act(source, "withdraw");

  const res = await call("POST", "/editorial-queue/actions", { action: "notice", threads: [thread] });
  expect(res.results).toHaveLength(1);
  expect(res.results[0], JSON.stringify(res.results[0])).toMatchObject({ thread, ok: true });

  const latest = await env.DB.prepare("SELECT * FROM versions WHERE item_id = ? ORDER BY version DESC LIMIT 1").bind(thread).first<{ version: number }>();
  expect(latest!.version).toBeGreaterThan((quoted as { version: number }).version);
  expect(JSON.stringify(latest)).not.toContain(SECRET);
  const working = (await env.DB.prepare("SELECT content_md FROM items WHERE id = ?").bind(thread).first<{ content_md: string }>())!.content_md;
  expect(working).not.toContain(SECRET);
  expect(working).toMatch(/^\[TK\]impyrt=A quotation from .* stood here; the source was withdrawn.*\[\/TK\]\n\/\* why I quote this \*\/\n\nMy words\.$/);
});
