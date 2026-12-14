// The live half of the migration oracle: does real D1 behave as
// `test-oracles/fake-d1-http.ts` assumes? Run by hand before an engine release
// (blygger-spec `docs/web-install-update-plan.md` §7.3): it creates a throwaway
// database in the given account, runs the real `applyMigrations` through the
// real HTTP client, prints each check, and deletes the database.
//
//   CF_PROBE_ACCOUNT=<account id> CF_PROBE_TOKEN=<token with D1 write> \
//     node --import tsx scripts/probe-cf-d1.ts
//
// `npx wrangler auth token` prints a suitable token after `wrangler login`.

import { acquireLock, applyMigrations, type MigrationFile } from "../src/installer/migrate.ts";
import { cloudflareD1 } from "../src/installer/d1-cloudflare.ts";

const account = process.env.CF_PROBE_ACCOUNT;
const token = process.env.CF_PROBE_TOKEN;
if (!account || !token) throw new Error("set CF_PROBE_ACCOUNT and CF_PROBE_TOKEN");
const api = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database`;
const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : `: ${JSON.stringify(detail)}`}`);
};

const created = (await (await fetch(api, { method: "POST", headers, body: JSON.stringify({ name: `blyg-installer-probe-${Date.now()}` }) })).json()) as { success: boolean; result?: { uuid: string }; errors?: unknown };
if (!created.success || !created.result) throw new Error(`could not create a probe database: ${JSON.stringify(created.errors)}`);
const id = created.result.uuid;
const db = cloudflareD1(account, id, token);
const now = Date.now();
const lockMs = 600_000;
const release: MigrationFile[] = [
  // Comments Wrangler accepts: a line comment after a statement, a block
  // comment holding a semicolon, and "--" inside a string literal.
  { name: "0001_items.sql", sql: "CREATE TABLE items (id INTEGER PRIMARY KEY, body TEXT NOT NULL); -- one\n/* block ; comment */\nINSERT INTO items VALUES (1, 'kept -- not a comment; really');" },
  { name: "0002_column.sql", sql: "-- leading comment\nALTER TABLE items ADD COLUMN c INTEGER DEFAULT 2;" },
  // A last statement with no semicolon, followed by a comment: Wrangler appends
  // its ledger INSERT after the comment and fails; the engine must not.
  { name: "0003_table.sql", sql: "CREATE TABLE extra (v INTEGER);\nINSERT INTO extra VALUES (3) -- no semicolon" },
];
const broken: MigrationFile = { name: "0004_broken.sql", sql: "CREATE TABLE half (v INTEGER);\nINSERT INTO nosuch VALUES (1);" };

try {
  const raw = await fetch(`${api}/${id}/query`, { method: "POST", headers, body: JSON.stringify({ sql: "SELECT * FROM nosuch" }) });
  const rawBody = (await raw.json()) as { errors?: { code: number }[] };
  check("an SQL error answers HTTP 400 with code 7500", raw.status === 400 && rawBody.errors?.[0]?.code === 7500, { status: raw.status, errors: rawBody.errors });

  const first = await applyMigrations(db, release, { job: "probe", now, lockMs });
  check("a fresh database takes every migration", first.status === "done" && first.applied.length === 3, first);
  const ledger = await db.query("SELECT name FROM d1_migrations ORDER BY id");
  check("the ledger lists them in order", ledger.ok && JSON.stringify(ledger.results[0].map((r) => r.name)) === JSON.stringify(release.map((f) => f.name)), ledger);

  const again = await applyMigrations(db, release, { job: "probe-2", now, lockMs });
  check("a second run finds nothing to do", again.status === "done" && again.applied.length === 0, again);

  const failed = await applyMigrations(db, [...release, broken], { job: "probe-3", now, lockMs });
  const half = await db.query("SELECT name FROM sqlite_master WHERE name = 'half'");
  check("a rejected migration stops the run and leaves no trace", failed.status === "failed" && failed.migration === broken.name && half.ok && half.results[0].length === 0, { failed, half });

  const held = await acquireLock(db, { job: "holder", now, lockMs });
  const locked = await applyMigrations(db, release, { job: "other", now, lockMs });
  check("a live lock holds another job off (INSERT … RETURNING)", held.ok && locked.status === "locked" && locked.holder === "holder", { held, locked });
  const later = await applyMigrations(db, release, { job: "other", now: now + lockMs, lockMs });
  check("the lock is free from its end on", later.status === "done", later);

  const rows = await db.query("SELECT id, body, c FROM items");
  check("rows survive every run", rows.ok && JSON.stringify(rows.results[0]) === JSON.stringify([{ id: 1, body: "kept -- not a comment; really", c: 2 }]), rows);
} finally {
  const gone = (await (await fetch(`${api}/${id}`, { method: "DELETE", headers })).json()) as { success: boolean };
  console.log(`${gone.success ? "deleted" : "COULD NOT DELETE"} probe database ${id}`);
}
process.exitCode = failures ? 1 : 0;
