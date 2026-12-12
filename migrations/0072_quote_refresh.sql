-- Quote refresh (blygger-spec docs/quote-refresh-plan.md §3.2, §9): the daemon's run
-- record, and the editorial queue its runs feed. Both studio-private; neither reaches
-- the wire, a backup restores them, and nothing derives them, so they are kept.
CREATE TABLE quote_refresh_runs (
  id TEXT PRIMARY KEY,
  trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  started TEXT NOT NULL,
  finished TEXT NOT NULL,
  -- Threads republished, and the quotes they re-baked.
  threads INTEGER NOT NULL,
  quotes INTEGER NOT NULL,
  flags INTEGER NOT NULL,
  -- JSON: [{thread, reason, quotes?: [{id, class}]}] — never republished by this run.
  skipped_json TEXT NOT NULL DEFAULT '[]',
  -- JSON: thread ids held back by the per-origin mention cap, for the next run.
  deferred_json TEXT NOT NULL DEFAULT '[]',
  -- JSON: [{thread, error}].
  errors_json TEXT NOT NULL DEFAULT '[]',
  -- Largest gap in milliseconds between two consecutive publishes of this run, from
  -- their versions' published_at; NULL with fewer than two. A guided target, not a law
  -- (blygger-spec RFC-9 tier 2; first-refusal-plan.md §8.2): about a second, readers
  -- tolerate 15 s.
  largest_gap_ms INTEGER
);
CREATE INDEX quote_refresh_runs_started ON quote_refresh_runs (started DESC);

-- One backlog, two kinds of entry (plan §9.4): a refreshed quote whose meaning may have
-- changed ('flag'), and a thread that cannot be republished until it is edited
-- ('blocked'). An entry is open until dismissed or closed by what it waited for.
CREATE TABLE editorial_queue (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('flag', 'blocked')),
  thread_id TEXT NOT NULL,
  run_id TEXT,
  -- flag: the quote re-baked, its origin ('' for own), and its text before and after.
  quote_id TEXT,
  quote_origin TEXT,
  old_text TEXT,
  new_text TEXT,
  -- flag: 'not-judged' | 'same-meaning' | 'meaning-changed' | 'reversed' | 'error'.
  label TEXT,
  -- blocked: JSON [{id, origin?, class}] — the quotes in the way.
  blockers_json TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'closed')),
  created TEXT NOT NULL,
  resolved TEXT
);
CREATE INDEX editorial_queue_open ON editorial_queue (status, kind, thread_id);
-- At most one open blocked entry per thread (plan §9.6 law 10).
CREATE UNIQUE INDEX editorial_queue_one_blocked ON editorial_queue (thread_id) WHERE kind = 'blocked' AND status = 'open';
