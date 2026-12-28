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
