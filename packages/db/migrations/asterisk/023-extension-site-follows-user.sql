-- An extension assigned to a user is at that user's site (their membership in the account),
-- so extensions.site_id is only stored for unassigned extensions (rooms, fax, common areas).

BEGIN;

UPDATE asterisk.extensions SET site_id = NULL WHERE assigned_user_id IS NOT NULL;

ALTER TABLE asterisk.extensions
  ADD CONSTRAINT extensions_site_follows_user_check CHECK (assigned_user_id IS NULL OR site_id IS NULL);

COMMIT;
