-- A user extension is at its assigned user's site (the primary site until it has a user), so
-- only the other types (rooms, fax, common areas, departments) store a site.

BEGIN;

UPDATE asterisk.extensions SET site_id = NULL WHERE type = 'user';

ALTER TABLE asterisk.extensions
  DROP CONSTRAINT IF EXISTS extensions_site_follows_user_check,
  ADD CONSTRAINT extensions_user_site_check CHECK (type <> 'user' OR site_id IS NULL);

COMMIT;
