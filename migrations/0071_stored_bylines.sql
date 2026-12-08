-- The byline is stored, not built at serve time (blygger-spec docs/multi-author-plan.md §4, M1).
-- Until now `author` was built from settings each time a document was served, so a
-- settings change rewrote the byline of every published item, pinned files included,
-- whose bytes are meant to be permanent. From here a version keeps the `author`
-- object it was published with. NULL is a version published before this migration:
-- it is served as before, from settings, so nothing anyone fetches changes today.
-- `items.author_id` says whose item it is; every item is the owner's until people exist (M3).
ALTER TABLE versions ADD COLUMN author_json TEXT;
ALTER TABLE private_versions ADD COLUMN author_json TEXT;
ALTER TABLE items ADD COLUMN author_id TEXT NOT NULL DEFAULT 'owner';


-- The change triggers guard every column (the polling-cache-schema oracle,
-- docs/d1-polling-cache-design.md R1), so they are rebuilt with the new ones: a
-- stored byline is part of the served document, so `versions.author_json` moves
-- reading and feed as the other document columns do; `items.author_id` is not
-- served yet and moves `items` only. Rebuilt from 0063 and 0067.
DROP TRIGGER IF EXISTS change_versions_update;
CREATE TRIGGER change_versions_update
AFTER UPDATE ON versions
WHEN OLD."kind" IS NOT NEW."kind" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."generated_json" IS NOT NEW."generated_json" OR OLD."item_id" IS NOT NEW."item_id" OR OLD."note" IS NOT NEW."note" OR OLD."note_generated" IS NOT NEW."note_generated" OR OLD."pinned" IS NOT NEW."pinned" OR OLD."pinned_at" IS NOT NEW."pinned_at" OR OLD."published_at" IS NOT NEW."published_at" OR OLD."stub_cite" IS NOT NEW."stub_cite" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."transclusions" IS NOT NEW."transclusions" OR OLD."links_json" IS NOT NEW."links_json" OR OLD."version" IS NOT NEW."version" OR OLD."source_md" IS NOT NEW."source_md" OR OLD."source_provenance_json" IS NOT NEW."source_provenance_json" OR OLD."author_json" IS NOT NEW."author_json"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET
    items=items+(1),
    reading=reading+(CASE WHEN (OLD."pinned" IS NOT NEW."pinned" OR OLD."kind" IS NOT NEW."kind" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."item_id" IS NOT NEW."item_id" OR OLD."note" IS NOT NEW."note" OR OLD."note_generated" IS NOT NEW."note_generated" OR OLD."published_at" IS NOT NEW."published_at" OR OLD."stub_cite" IS NOT NEW."stub_cite" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."transclusions" IS NOT NEW."transclusions" OR OLD."links_json" IS NOT NEW."links_json" OR OLD."version" IS NOT NEW."version" OR OLD."author_json" IS NOT NEW."author_json") THEN 1 ELSE 0 END),
    feed=feed+(CASE WHEN (OLD."kind" IS NOT NEW."kind" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."item_id" IS NOT NEW."item_id" OR OLD."note" IS NOT NEW."note" OR OLD."note_generated" IS NOT NEW."note_generated" OR OLD."published_at" IS NOT NEW."published_at" OR OLD."stub_cite" IS NOT NEW."stub_cite" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."transclusions" IS NOT NEW."transclusions" OR OLD."links_json" IS NOT NEW."links_json" OR OLD."version" IS NOT NEW."version" OR OLD."author_json" IS NOT NEW."author_json") THEN 1 ELSE 0 END)
  WHERE id=1;
END;

DROP TRIGGER IF EXISTS change_items_update;
CREATE TRIGGER change_items_update
AFTER UPDATE ON items
WHEN OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."dirty" IS NOT NEW."dirty" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."highlight_override" IS NOT NEW."highlight_override" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."responses_override" IS NOT NEW."responses_override" OR OLD."show_responses" IS NOT NEW."show_responses" OR OLD."status" IS NOT NEW."status" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."tk_provenance_json" IS NOT NEW."tk_provenance_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."revision" IS NOT NEW."revision" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail" OR OLD."tangled_from" IS NOT NEW."tangled_from" OR OLD."private_taint" IS NOT NEW."private_taint" OR OLD."author_id" IS NOT NEW."author_id"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET
    items=items+(1),
    reading=reading+(CASE WHEN (OLD.status IN ('public','withdrawn','private') OR NEW.status IN ('public','withdrawn','private')) AND (OLD."created" IS NOT NEW."created" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."status" IS NOT NEW."status" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail") THEN 1 ELSE 0 END),
    hoppers=hoppers+(CASE WHEN (OLD.id IS NOT NEW.id OR OLD.status IS NOT NEW.status OR OLD."private_taint" IS NOT NEW."private_taint") AND EXISTS(SELECT 1 FROM hopper_items WHERE subscription_id = '~own' AND (remote_id = OLD.id OR remote_id = NEW.id)) THEN 1 ELSE 0 END),
    feed=feed+(CASE WHEN ((OLD.status IN ('public','withdrawn') OR NEW.status IN ('public','withdrawn')) AND (OLD."created" IS NOT NEW."created" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."status" IS NOT NEW."status" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version")) OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" THEN 1 ELSE 0 END)
  WHERE id=1;
END;
