-- Asterisk Integration - Phase 2: Extensions — align device column DEFAULTS to reality.
-- Runs against the SEPARATE local PostgreSQL database (wisecall_asterisk).
--
-- The application layer always passes explicit values for these columns, so these are
-- just belt-and-suspenders defaults. The original defaults are now stale and no longer
-- match the proven a standard PBX model we settled on:
--
--   max_contacts : 5 -> 1   One registration per DEVICE (a standard PBX default). Multiple
--                           phones on one extension = multiple DEVICES, not multiple
--                           contacts on one AOR. max_contacts>1 only when the SAME
--                           credentials must register on several phones at once.
--   codecs       : 'opus,ulaw' -> 'ulaw,alaw,gsm,g726,g722'   a standard PBX default codec set
--                           (all built-in; no codec_opus module required on the box).
--
-- Existing rows were already migrated in-app; this only changes the column DEFAULT so new
-- rows created by any path land on the correct values.

BEGIN;

ALTER TABLE devices ALTER COLUMN max_contacts SET DEFAULT 1;
ALTER TABLE devices ALTER COLUMN codecs       SET DEFAULT 'ulaw,alaw,gsm,g726,g722';

COMMIT;
