-- Asterisk Integration - Phase 4: Extension types + owner (promote to main Extensions page)
-- Runs against the SEPARATE local PostgreSQL database (wisecall_asterisk). Idempotent.
--
-- Promotes the native-Asterisk extensions model to the top-level Extensions page, which
-- must behave exactly like the FreePBX side. Two additions:
--
--   type           FreePBX-style extension type: 'user' | 'department' | 'common_area'
--                  | 'room'. Drives the same type grouping + per-type permission gating
--                  (extensions.users|departments|common_area|rooms.<action>) as FreePBX.
--
--   assigned_user_id  Loose reference to a core (Supabase) app user, exactly like account_id
--                  elsewhere (no cross-DB FK) — the SAME "assigned user" concept as the
--                  FreePBX side (user_extensions link). A 'user'-type extension is assigned
--                  to an app user; this powers the per-user top-left webphone launcher and
--                  per-user access, matching FreePBX /webphone/me. Null for the shared
--                  room/department/common_area types. (Migration 009 renames the original
--                  owner_user_id column to this name on already-migrated databases.)

BEGIN;

ALTER TABLE extensions
  ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'user';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'asterisk_extensions_type_check'
  ) THEN
    ALTER TABLE extensions
      ADD CONSTRAINT asterisk_extensions_type_check
      CHECK (type IN ('user', 'department', 'common_area', 'room'));
  END IF;
END$$;

ALTER TABLE extensions
  ADD COLUMN IF NOT EXISTS assigned_user_id UUID;

CREATE INDEX IF NOT EXISTS idx_asterisk_extensions_assigned_user_id
  ON extensions (assigned_user_id);

COMMENT ON COLUMN extensions.type IS
  'FreePBX-style extension type: user|department|common_area|room (type grouping + per-type permissions)';
COMMENT ON COLUMN extensions.assigned_user_id IS
  'Loose ref to a core (Supabase) app user assigned to a user-type extension (FreePBX assigned-user concept; per-user webphone/access); null for shared types';

COMMIT;
