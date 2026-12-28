-- Merge-in (spec 0.4 §16.17, decision #127). A merge copies a pinned version's
-- words into another item and says so twice: `merged_from` on the absorbing
-- version's changelog entry, `merged_into` on the absorbed item's withdrawal
-- endcap. Readers act only when both agree.
--
-- items.merge_pending_json: the working copy's merges, waiting for its next
--   public publish, which moves them into the new version and clears this.
--   Discarding or restoring the working copy clears it.
-- versions.merged_from_json: the merged versions, written with the version and
--   never changed after (§16.17 rule 1).
-- versions.merged_into_json: on a withdrawal endcap only, the version that
--   absorbed this item (§16.17 rule 2).
-- imported_items.merged_into_json: an imported endcap's `merged_into`, kept
--   so the reader can check it against the target's own changelog.
ALTER TABLE items ADD COLUMN merge_pending_json TEXT;
ALTER TABLE versions ADD COLUMN merged_from_json TEXT;
ALTER TABLE versions ADD COLUMN merged_into_json TEXT;
ALTER TABLE imported_items ADD COLUMN merged_into_json TEXT;

-- The change domain sees every column (migration 0032, docs/d1-polling-cache-design.md R1).
-- The three update triggers, as 0073, 0071 and 0068 left them, with the new columns'
-- guards. A pending merge is working copy, so it moves `items` alone. A version's
-- merged_from and merged_into are on its public document and in Reading, so they move
-- Reading and the feed like the version's other content. A held item's merged_into is
-- part of the import, and Reading already moves on every change to a held row.
DROP TRIGGER IF EXISTS change_items_update;
CREATE TRIGGER change_items_update
AFTER UPDATE ON items
WHEN OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."dirty" IS NOT NEW."dirty" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."highlight_override" IS NOT NEW."highlight_override" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."responses_override" IS NOT NEW."responses_override" OR OLD."show_responses" IS NOT NEW."show_responses" OR OLD."status" IS NOT NEW."status" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."tk_provenance_json" IS NOT NEW."tk_provenance_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."revision" IS NOT NEW."revision" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail" OR OLD."tangled_from" IS NOT NEW."tangled_from" OR OLD."private_taint" IS NOT NEW."private_taint" OR OLD."author_id" IS NOT NEW."author_id" OR OLD."tk_records_json" IS NOT NEW."tk_records_json" OR OLD."merge_pending_json" IS NOT NEW."merge_pending_json"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET
    items=items+(1),
    reading=reading+(CASE WHEN (OLD.status IN ('public','withdrawn','private') OR NEW.status IN ('public','withdrawn','private')) AND (OLD."created" IS NOT NEW."created" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."status" IS NOT NEW."status" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail") THEN 1 ELSE 0 END),
    hoppers=hoppers+(CASE WHEN (OLD.id IS NOT NEW.id OR OLD.status IS NOT NEW.status OR OLD."private_taint" IS NOT NEW."private_taint") AND EXISTS(SELECT 1 FROM hopper_items WHERE subscription_id = '~own' AND (remote_id = OLD.id OR remote_id = NEW.id)) THEN 1 ELSE 0 END),
    feed=feed+(CASE WHEN ((OLD.status IN ('public','withdrawn') OR NEW.status IN ('public','withdrawn')) AND (OLD."created" IS NOT NEW."created" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."status" IS NOT NEW."status" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version")) OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" THEN 1 ELSE 0 END)
  WHERE id=1;
END;

DROP TRIGGER IF EXISTS change_versions_update;
CREATE TRIGGER change_versions_update
AFTER UPDATE ON versions
WHEN OLD."kind" IS NOT NEW."kind" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."generated_json" IS NOT NEW."generated_json" OR OLD."item_id" IS NOT NEW."item_id" OR OLD."note" IS NOT NEW."note" OR OLD."note_generated" IS NOT NEW."note_generated" OR OLD."pinned" IS NOT NEW."pinned" OR OLD."pinned_at" IS NOT NEW."pinned_at" OR OLD."published_at" IS NOT NEW."published_at" OR OLD."stub_cite" IS NOT NEW."stub_cite" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."transclusions" IS NOT NEW."transclusions" OR OLD."links_json" IS NOT NEW."links_json" OR OLD."version" IS NOT NEW."version" OR OLD."source_md" IS NOT NEW."source_md" OR OLD."source_provenance_json" IS NOT NEW."source_provenance_json" OR OLD."author_json" IS NOT NEW."author_json" OR OLD."merged_from_json" IS NOT NEW."merged_from_json" OR OLD."merged_into_json" IS NOT NEW."merged_into_json"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET
    items=items+(1),
    reading=reading+(CASE WHEN (OLD."pinned" IS NOT NEW."pinned" OR OLD."kind" IS NOT NEW."kind" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."item_id" IS NOT NEW."item_id" OR OLD."note" IS NOT NEW."note" OR OLD."note_generated" IS NOT NEW."note_generated" OR OLD."published_at" IS NOT NEW."published_at" OR OLD."stub_cite" IS NOT NEW."stub_cite" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."transclusions" IS NOT NEW."transclusions" OR OLD."links_json" IS NOT NEW."links_json" OR OLD."version" IS NOT NEW."version" OR OLD."author_json" IS NOT NEW."author_json" OR OLD."merged_from_json" IS NOT NEW."merged_from_json" OR OLD."merged_into_json" IS NOT NEW."merged_into_json") THEN 1 ELSE 0 END),
    feed=feed+(CASE WHEN (OLD."kind" IS NOT NEW."kind" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."item_id" IS NOT NEW."item_id" OR OLD."note" IS NOT NEW."note" OR OLD."note_generated" IS NOT NEW."note_generated" OR OLD."published_at" IS NOT NEW."published_at" OR OLD."stub_cite" IS NOT NEW."stub_cite" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."transclusions" IS NOT NEW."transclusions" OR OLD."links_json" IS NOT NEW."links_json" OR OLD."version" IS NOT NEW."version" OR OLD."author_json" IS NOT NEW."author_json" OR OLD."merged_from_json" IS NOT NEW."merged_from_json" OR OLD."merged_into_json" IS NOT NEW."merged_into_json") THEN 1 ELSE 0 END)
  WHERE id=1;
END;

DROP TRIGGER IF EXISTS change_imported_items_update;
CREATE TRIGGER change_imported_items_update
AFTER UPDATE ON imported_items
WHEN OLD."author_json" IS NOT NEW."author_json" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."forked_from_json" IS NOT NEW."forked_from_json" OR OLD."generated_json" IS NOT NEW."generated_json" OR OLD."kind" IS NOT NEW."kind" OR OLD."l0" IS NOT NEW."l0" OR OLD."media_json" IS NOT NEW."media_json" OR OLD."observed_at" IS NOT NEW."observed_at" OR OLD."page" IS NOT NEW."page" OR OLD."pinned_version_retained" IS NOT NEW."pinned_version_retained" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."state" IS NOT NEW."state" OR OLD."stub_of_json" IS NOT NEW."stub_of_json" OR OLD."subscription_id" IS NOT NEW."subscription_id" OR OLD."syndication_json" IS NOT NEW."syndication_json" OR OLD."transclusions_json" IS NOT NEW."transclusions_json" OR OLD."links_json" IS NOT NEW."links_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail" OR OLD."changelog_json" IS NOT NEW."changelog_json" OR OLD."maintenance_json" IS NOT NEW."maintenance_json" OR OLD."merged_into_json" IS NOT NEW."merged_into_json"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET thumb_labels=thumb_labels+(CASE WHEN (OLD.content_html IS NOT NEW.content_html OR OLD.subscription_id IS NOT NEW.subscription_id OR OLD.remote_id IS NOT NEW.remote_id) AND (EXISTS(SELECT 1 FROM subscriptions source JOIN subscriptions target ON rtrim(target.origin,'/')=rtrim(source.origin,'/') JOIN signals sig ON sig.subscription_id=target.id AND sig.remote_id=OLD.remote_id WHERE source.id=OLD.subscription_id AND source.hopper_feed IS NULL) OR EXISTS(SELECT 1 FROM subscriptions source JOIN subscriptions target ON rtrim(target.origin,'/')=rtrim(source.origin,'/') JOIN signals sig ON sig.subscription_id=target.id AND sig.remote_id=NEW.remote_id WHERE source.id=NEW.subscription_id AND source.hopper_feed IS NULL)) THEN 1 ELSE 0 END), imports=imports+(CASE WHEN EXISTS(SELECT 1 FROM subscriptions WHERE id=OLD.subscription_id OR id=NEW.subscription_id) AND (OLD."author_json" IS NOT NEW."author_json" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."forked_from_json" IS NOT NEW."forked_from_json" OR OLD."generated_json" IS NOT NEW."generated_json" OR OLD."kind" IS NOT NEW."kind" OR OLD."l0" IS NOT NEW."l0" OR OLD."observed_at" IS NOT NEW."observed_at" OR OLD."page" IS NOT NEW."page" OR OLD."pinned_version_retained" IS NOT NEW."pinned_version_retained" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."state" IS NOT NEW."state" OR OLD."stub_of_json" IS NOT NEW."stub_of_json" OR OLD."subscription_id" IS NOT NEW."subscription_id" OR OLD."syndication_json" IS NOT NEW."syndication_json" OR OLD."transclusions_json" IS NOT NEW."transclusions_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."merged_into_json" IS NOT NEW."merged_into_json") THEN 1 ELSE 0 END),
    reading=reading+(1),
    hoppers=hoppers+(CASE WHEN (OLD."author_json" IS NOT NEW."author_json" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."forked_from_json" IS NOT NEW."forked_from_json" OR OLD."generated_json" IS NOT NEW."generated_json" OR OLD."kind" IS NOT NEW."kind" OR OLD."l0" IS NOT NEW."l0" OR OLD."media_json" IS NOT NEW."media_json" OR OLD."observed_at" IS NOT NEW."observed_at" OR OLD."page" IS NOT NEW."page" OR OLD."pinned_version_retained" IS NOT NEW."pinned_version_retained" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."state" IS NOT NEW."state" OR OLD."stub_of_json" IS NOT NEW."stub_of_json" OR OLD."subscription_id" IS NOT NEW."subscription_id" OR OLD."syndication_json" IS NOT NEW."syndication_json" OR OLD."transclusions_json" IS NOT NEW."transclusions_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version") AND EXISTS(SELECT 1 FROM hopper_items WHERE (subscription_id=OLD.subscription_id AND remote_id=OLD.remote_id) OR (subscription_id=NEW.subscription_id AND remote_id=NEW.remote_id)) THEN 1 ELSE 0 END),
    feed=feed+(CASE WHEN (OLD."kind" IS NOT NEW."kind" OR OLD."page" IS NOT NEW."page" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."subscription_id" IS NOT NEW."subscription_id") THEN 1 ELSE 0 END)
  WHERE id=1;
END;
