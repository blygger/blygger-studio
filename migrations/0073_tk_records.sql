-- What each generation record was written for (studio#226). tk_provenance_json holds
-- the records by position, and an edit that adds, drops or moves a scope used to hand
-- one to its neighbour. This column keeps the scopes of the last readable working copy,
-- each with its record, and the records whose scope is gone for now (cut, or
-- half-typed), so the record finds its scope again. Studio-private; null until a save
-- or a generate finds a record to keep, and then seeded from tk_provenance_json.
ALTER TABLE items ADD COLUMN tk_records_json TEXT;

-- The change domain sees every column of items (migration 0032, docs/d1-polling-cache-design.md R1):
-- the update trigger, as 0071 left it, with the new column's guard.
DROP TRIGGER IF EXISTS change_items_update;
CREATE TRIGGER change_items_update
AFTER UPDATE ON items
WHEN OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."dirty" IS NOT NEW."dirty" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."highlight_override" IS NOT NEW."highlight_override" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."responses_override" IS NOT NEW."responses_override" OR OLD."show_responses" IS NOT NEW."show_responses" OR OLD."status" IS NOT NEW."status" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."tk_provenance_json" IS NOT NEW."tk_provenance_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."revision" IS NOT NEW."revision" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail" OR OLD."tangled_from" IS NOT NEW."tangled_from" OR OLD."private_taint" IS NOT NEW."private_taint" OR OLD."author_id" IS NOT NEW."author_id" OR OLD."tk_records_json" IS NOT NEW."tk_records_json"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET
    items=items+(1),
    reading=reading+(CASE WHEN (OLD.status IN ('public','withdrawn','private') OR NEW.status IN ('public','withdrawn','private')) AND (OLD."created" IS NOT NEW."created" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."status" IS NOT NEW."status" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail") THEN 1 ELSE 0 END),
    hoppers=hoppers+(CASE WHEN (OLD.id IS NOT NEW.id OR OLD.status IS NOT NEW.status OR OLD."private_taint" IS NOT NEW."private_taint") AND EXISTS(SELECT 1 FROM hopper_items WHERE subscription_id = '~own' AND (remote_id = OLD.id OR remote_id = NEW.id)) THEN 1 ELSE 0 END),
    feed=feed+(CASE WHEN ((OLD.status IN ('public','withdrawn') OR NEW.status IN ('public','withdrawn')) AND (OLD."created" IS NOT NEW."created" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."status" IS NOT NEW."status" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version")) OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" THEN 1 ELSE 0 END)
  WHERE id=1;
END;
