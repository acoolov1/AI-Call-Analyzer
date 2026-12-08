-- Permission overrides apply to one account membership instead of every account a user
-- belongs to. Overrides reference the membership, so removing the membership, the user or
-- the account removes them too. Existing overrides are copied to each of the user's
-- memberships so nobody's access changes.

BEGIN;

ALTER TABLE core.user_permission_overrides ADD COLUMN account_id uuid;
ALTER TABLE core.user_permission_overrides DROP CONSTRAINT user_permission_overrides_pkey;

INSERT INTO core.user_permission_overrides (user_id, account_id, permission_id, granted, created_at, updated_at)
SELECT o.user_id, m.account_id, o.permission_id, o.granted, o.created_at, o.updated_at
FROM core.user_permission_overrides o
JOIN core.user_account_memberships m ON m.user_id = o.user_id
WHERE o.account_id IS NULL;

DELETE FROM core.user_permission_overrides WHERE account_id IS NULL;

ALTER TABLE core.user_permission_overrides
  ALTER COLUMN account_id SET NOT NULL,
  DROP CONSTRAINT user_permission_overrides_user_id_fkey,
  ADD PRIMARY KEY (user_id, account_id, permission_id),
  ADD CONSTRAINT user_permission_overrides_membership_fkey
    FOREIGN KEY (user_id, account_id)
    REFERENCES core.user_account_memberships (user_id, account_id)
    ON DELETE CASCADE;

COMMIT;
