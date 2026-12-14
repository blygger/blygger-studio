// The installer's view of a D1 database: Cloudflare's HTTP query endpoint
// (`POST /accounts/{account}/d1/database/{id}/query`), which the engine reaches
// with the owner's OAuth token from outside the Worker.
//
// Two behaviours of the real endpoint, measured on 2026-12-13 against a
// throwaway database (blygger-spec `docs/web-install-update-plan.md` §2, rows 5
// and 6), are what the migration runner is built on:
//
// - One request is atomic. A request whose second statement failed left no
//   trace of its first statement, so a migration's SQL and its ledger row sent
//   together land together or not at all.
// - Rows the engine writes to `d1_migrations` are read back by
//   `wrangler d1 migrations list` as applied, so Wrangler and the engine can
//   take turns on one database.

/** One request's answer: every statement's rows, or the SQL error that rolled it back. */
export type D1HttpAnswer =
  | { ok: true; results: Record<string, unknown>[][] }
  | { ok: false; error: string };

/**
 * Sends one request of one or more statements. Resolves with the database's
 * answer; rejects only when the request's fate is unknown (a network failure,
 * a timeout, a lost response), in which case it may or may not have applied.
 */
export interface D1Http {
  query(sql: string): Promise<D1HttpAnswer>;
}
