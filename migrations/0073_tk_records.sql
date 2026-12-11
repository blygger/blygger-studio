-- What each generation record was written for (studio#226). tk_provenance_json holds
-- the records by position, and an edit that adds, drops or moves a scope used to hand
-- one to its neighbour. This column keeps the scopes of the last readable working copy,
-- each with its record, and the records whose scope is gone for now (cut, or
-- half-typed), so the record finds its scope again. Studio-private; null until a save
-- or a generate finds a record to keep, and then seeded from tk_provenance_json.
ALTER TABLE items ADD COLUMN tk_records_json TEXT;
