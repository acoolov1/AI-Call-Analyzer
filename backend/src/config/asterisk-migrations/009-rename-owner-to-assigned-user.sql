-- Asterisk Integration - Phase 4 follow-up: rename owner_user_id -> assigned_user_id.
-- Runs against wisecall_asterisk. Idempotent + safe to re-run (the runner re-applies all
-- files each time).
--
-- Background: migration 008 originally added `owner_user_id`; we renamed it to
-- `assigned_user_id` to match the FreePBX "assigned user" concept (and to avoid inventing an
-- "owner" notion). 008 now creates `assigned_user_id` directly, so on a FRESH database this
-- migration is a no-op. On an ALREADY-MIGRATED database (which still has the old
-- `owner_user_id`), this copies any data across and drops the old column.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'extensions' AND column_name = 'owner_user_id'
  ) THEN
    -- assigned_user_id already exists (created by the edited 008); fold data across then drop.
    UPDATE extensions
       SET assigned_user_id = owner_user_id
     WHERE assigned_user_id IS NULL AND owner_user_id IS NOT NULL;
    ALTER TABLE extensions DROP COLUMN owner_user_id;
  END IF;
END$$;
