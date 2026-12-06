-- One user per extension (unassigned extensions unaffected).
-- Fails if duplicate assignments exist; clear them before first apply.
DROP INDEX IF EXISTS asterisk.idx_asterisk_extensions_assigned_user_id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_asterisk_extensions_assigned_user
  ON asterisk.extensions (assigned_user_id)
  WHERE assigned_user_id IS NOT NULL;
