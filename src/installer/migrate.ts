// Applying a release's migrations to an installation's D1 over HTTP
// (blygger-spec `docs/web-install-update-plan.md` §5.3). Owned by
// `test-oracles/installer-migrate.oracle.test.ts`.
//
// The ledger is Wrangler's own `d1_migrations` table, so `npm run upgrade`,
// `wrangler d1 migrations apply` and this engine can take turns on one
// database. Each migration travels with its ledger row in one request, which
// D1 runs as one transaction: a migration is applied and recorded together or
// not at all, and an interrupted job leaves the database at a migration
// boundary. A retry reads the ledger again rather than trusting what it was
// told, because a request can apply while its answer is lost.

import type { D1Http } from "./d1-http.ts";

/** One migration file of a release, in the order the release lists them. */
export interface MigrationFile {
  name: string;
  sql: string;
}

export interface MigrateOptions {
  /** This job's id. A retry of an interrupted job passes the same id. */
  job: string;
  /** The current time in milliseconds. */
  now: number;
  /** How long a lock lasts before another job may take it over. */
  lockMs: number;
}

export type MigrateOutcome =
  | { status: "done"; applied: string[] }
  | { status: "failed"; applied: string[]; migration: string; error: string }
  | { status: "refused"; reason: string }
  | { status: "locked"; holder: string };

export type LockAnswer = { ok: true } | { ok: false; holder: string };

/** Wrangler's ledger, spelled as Wrangler creates it. */
const LEDGER = "CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);";
const LOCK = "CREATE TABLE IF NOT EXISTS installer_lock(id INTEGER PRIMARY KEY CHECK (id = 1), holder TEXT NOT NULL, expires INTEGER NOT NULL);";

/** A SQL string literal. The HTTP endpoint takes bound parameters only for a single statement. */
const text = (value: string) => `'${value.replaceAll("'", "''")}'`;

async function rows(db: D1Http, sql: string) {
  const answer = await db.query(sql);
  if (!answer.ok) throw new Error(answer.error);
  return answer.results[answer.results.length - 1] ?? [];
}

/**
 * Takes the installation's lock for `job`, or reports who holds it. A lock is
 * live until `now` reaches its end; the job that holds it may take it again
 * (a retry), and any job may take it from its end on. Taking it is one
 * statement that returns the new holder, because a holder read in a second
 * request can already be gone: when the take fails and the lock is then found
 * free, the holder finished in between, and the take is tried again.
 */
export async function acquireLock(db: D1Http, { job, now, lockMs }: MigrateOptions): Promise<LockAnswer> {
  await rows(db, `${LEDGER}\n${LOCK}`);
  for (;;) {
    const [taken] = await rows(db, `INSERT INTO installer_lock (id, holder, expires) VALUES (1, ${text(job)}, ${now + lockMs})
  ON CONFLICT (id) DO UPDATE SET holder = excluded.holder, expires = excluded.expires
  WHERE installer_lock.holder = excluded.holder OR installer_lock.expires <= ${now}
  RETURNING holder`);
    if (taken) return { ok: true };
    const [held] = await rows(db, "SELECT holder FROM installer_lock WHERE id = 1");
    if (held) return { ok: false, holder: String(held.holder) };
  }
}

/**
 * Applies the release's migrations that the ledger does not yet record, in the
 * release's order. Refuses, changing nothing, when the ledger is not a prefix
 * of the release's list. Stops at the first migration D1 rejects.
 */
export async function applyMigrations(db: D1Http, files: readonly MigrationFile[], options: MigrateOptions): Promise<MigrateOutcome> {
  const lock = await acquireLock(db, options);
  if (!lock.ok) return { status: "locked", holder: lock.holder };
  try {
    const ledger = (await rows(db, "SELECT name FROM d1_migrations ORDER BY id")).map((row) => String(row.name));
    const at = ledger.findIndex((name, i) => name !== files[i]?.name);
    if (at >= 0) return { status: "refused", reason: `the ledger's migration ${at + 1} is ${ledger[at]}, where the release lists ${files[at]?.name ?? "nothing"}` };
    const applied: string[] = [];
    for (const file of files.slice(ledger.length)) {
      const answer = await db.query(`${file.sql}\n;\nINSERT INTO d1_migrations (name) VALUES (${text(file.name)});`);
      if (!answer.ok) return { status: "failed", applied, migration: file.name, error: answer.error };
      applied.push(file.name);
    }
    return { status: "done", applied };
  } finally {
    await db.query(`DELETE FROM installer_lock WHERE id = 1 AND holder = ${text(options.job)};`);
  }
}
