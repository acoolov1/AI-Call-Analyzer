-- Phase 3: Re-key devices from user-scoped to site-scoped
-- Devices belong to a site (and account), not a user.
-- Already applied — this file documents the changes.

-- 1. Make user_id nullable on devices
ALTER TABLE devices ALTER COLUMN user_id DROP NOT NULL;

-- 2. Make account_id and site_id NOT NULL on devices
ALTER TABLE devices ALTER COLUMN account_id SET NOT NULL;
ALTER TABLE devices ALTER COLUMN site_id SET NOT NULL;

-- 3. Change devices.user_id FK from CASCADE to SET NULL
ALTER TABLE devices DROP CONSTRAINT IF EXISTS devices_user_id_fkey;
ALTER TABLE devices ADD CONSTRAINT devices_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

-- 4. Change devices.account_id FK to CASCADE
ALTER TABLE devices DROP CONSTRAINT IF EXISTS devices_account_id_fkey;
ALTER TABLE devices ADD CONSTRAINT devices_account_id_fkey
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;

-- 5. device_extensions.user_id is already nullable
-- 6. device_provision_logs.user_id is already nullable with ON DELETE SET NULL
