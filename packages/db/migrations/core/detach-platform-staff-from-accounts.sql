-- Platform staff (super_admin, admin) get their access from their role, not from an account,
-- so they never point at one.

UPDATE core.users
SET account_id = NULL,
    site_id = NULL,
    updated_at = NOW()
WHERE role IN ('super_admin', 'admin')
  AND (account_id IS NOT NULL OR site_id IS NOT NULL);
