/** A stand-in for Cloudflare's D1 HTTP query endpoint over native SQLite.
 *
 * It reproduces the two behaviours the migration runner relies on, both
 * measured against real D1 on 2026-12-13 (blygger-spec
 * `docs/web-install-update-plan.md` §2, rows 5 and 6): one request is one
 * transaction, so a failing statement leaves no trace of the request; and the
 * database serves requests one at a time. A request of a single statement
 * returns its rows (a SELECT, or a write with RETURNING); the runner reads
 * results only from such requests.
 *
 * A transport can die. `dieAt` names the request (0-based, per transport) at
 * which the connection is lost, and whether that request reached the database
 * first; every later request on that transport rejects without applying, as a
 * process that was killed sends nothing more. `yields` delays each request by
 * that many microtask turns, so two transports interleave in a chosen order.
 */
import { DatabaseSync } from 'node:sqlite';
import type { D1Http, D1HttpAnswer } from '../src/installer/d1-http.ts';

export interface TransportFaults {
  dieAt?: { request: number; applied: boolean };
  yields?: readonly number[];
}

export class Unreachable extends Error {
  constructor() { super('connection lost'); this.name = 'Unreachable'; }
}

const singleStatement = (sql: string) => /^[^;]*;?\s*$/.test(sql);

export class FakeD1 {
  readonly sqlite = new DatabaseSync(':memory:');

  /** Runs one request as the endpoint does: atomically, or not at all. */
  run(sql: string): D1HttpAnswer {
    if (singleStatement(sql)) {
      try { return { ok: true, results: [this.sqlite.prepare(sql).all().map((row) => ({ ...row }))] }; } catch (error) { return { ok: false, error: String((error as Error).message) }; }
    }
    this.sqlite.exec('BEGIN');
    try {
      this.sqlite.exec(sql);
      this.sqlite.exec('COMMIT');
      return { ok: true, results: [] };
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      return { ok: false, error: String((error as Error).message) };
    }
  }

  transport(faults: TransportFaults = {}): D1Http {
    let sent = 0;
    let dead = false;
    return {
      query: async (sql) => {
        const index = sent++;
        for (let turn = 0; turn < (faults.yields?.[index] ?? 0); turn++) await Promise.resolve();
        if (dead) throw new Unreachable();
        if (faults.dieAt?.request === index) {
          dead = true;
          if (faults.dieAt.applied) this.run(sql);
          throw new Unreachable();
        }
        return this.run(sql);
      },
    };
  }

  close() { this.sqlite.close(); }
}
