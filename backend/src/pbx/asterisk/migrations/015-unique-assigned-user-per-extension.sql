-- One user -> at most one extension (industry-standard 1:1 for 'user'-type extensions).
--
-- Only 'user'-type extensions ever set assigned_user_id; shared types (department, room,
-- common_area) leave it NULL. A PARTIAL unique index over the non-null rows therefore enforces
-- "a user can own only one extension" while allowing any number of unassigned extensions.
--
-- This replaces the plain lookup index with a partial UNIQUE one: every lookup targets a
-- non-null assigned_user_id, so the unique index serves the same reads.
--
-- Idempotent (runner re-applies every file). NOTE: creating the unique index fails if duplicate
-- assignments already exist, so duplicates must be cleared before first apply.
DROP INDEX IF EXISTS asterisk.idx_asterisk_extensions_assigned_user_id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_asterisk_extensions_assigned_user
  ON asterisk.extensions (assigned_user_id)
  WHERE assigned_user_id IS NOT NULL;
