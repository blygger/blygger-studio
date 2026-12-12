-- The human page of another blyg's item this node does not import (0.80.0).
-- A stub made through the API for such an item froze its citation link as the
-- item document (decision #85), so "In response to" linked readers to JSON.
-- When a stub names a target we don't hold, the studio fetches the target's
-- item document once and keeps its `page` here; publish then freezes the page.
-- Studio-private, derived, and refetchable, so backups leave it out.
CREATE TABLE remote_pages (
  origin TEXT NOT NULL,
  id TEXT NOT NULL,
  -- Absolute http(s) URL, from the item document fetched at the origin's own surface.
  page TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (origin, id)
);
