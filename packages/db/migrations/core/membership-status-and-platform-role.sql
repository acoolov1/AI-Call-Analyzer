-- Account access is decided per membership, and users hold identity only.
--
--   * user_account_memberships.status / can_use_app: whether the person may work in that
--     account. Deactivating someone in one account no longer affects their other accounts.
--   * users.platform_role: 'super_admin' / 'admin' for platform staff, NULL for customers.
--     Customer roles live only on memberships.
--   * users.status stays as the person-wide switch (staff accounts, platform suspension).
--   * account_settings.users.* folds into users.* (identical grants, no overrides); one
--     members API is gated by users.*.
--
-- Additive: the old users.account_id / site_id / role / can_use_app columns are dropped by
-- drop-user-account-mirror.sql once the code no longer reads them.

ALTER TABLE core.user_account_memberships
  ADD COLUMN IF NOT EXISTS status varchar(20) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS can_use_app boolean NOT NULL DEFAULT true;

DO $$
BEGIN
  ALTER TABLE core.user_account_memberships
    ADD CONSTRAINT user_account_memberships_status_check CHECK (status IN ('active', 'inactive'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE core.users ADD COLUMN IF NOT EXISTS platform_role varchar(20);

DO $$
BEGIN
  ALTER TABLE core.users
    ADD CONSTRAINT users_platform_role_check CHECK (platform_role IN ('super_admin', 'admin'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Carry the per-user values over while the old columns still exist.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'core' AND table_name = 'users' AND column_name = 'can_use_app'
  ) THEN
    UPDATE core.user_account_memberships m
    SET status = CASE WHEN u.status = 'active' THEN 'active' ELSE 'inactive' END,
        can_use_app = u.can_use_app
    FROM core.users u
    WHERE u.id = m.user_id;

    UPDATE core.users
    SET platform_role = role
    WHERE role IN ('super_admin', 'admin') AND platform_role IS NULL;

    -- Staff "access" was can_use_app; for staff it is now the person-wide status.
    UPDATE core.users
    SET status = 'inactive'
    WHERE role IN ('super_admin', 'admin') AND can_use_app = false;

    -- Customer deactivation now lives on memberships.
    UPDATE core.users
    SET status = 'active'
    WHERE role NOT IN ('super_admin', 'admin');
  END IF;
END $$;

DELETE FROM core.permissions
WHERE key IN ('account_settings.users.view', 'account_settings.users.edit', 'account_settings.users.delete');
