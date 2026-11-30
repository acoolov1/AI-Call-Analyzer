-- Phase 1: Backfill account_id / site_id on devices, device_extensions, device_provision_logs
-- Ensures every row has tenancy columns populated from the owning user.
-- Safe to run multiple times (idempotent).

-- 1. Backfill devices.account_id and devices.site_id from users
UPDATE devices d
SET account_id = u.account_id
FROM users u
WHERE d.user_id = u.id AND d.account_id IS NULL AND u.account_id IS NOT NULL;

UPDATE devices d
SET site_id = u.site_id
FROM users u
WHERE d.user_id = u.id AND d.site_id IS NULL AND u.site_id IS NOT NULL;

-- 2. Backfill device_extensions.account_id from users
UPDATE device_extensions de
SET account_id = u.account_id
FROM users u
WHERE de.user_id = u.id AND de.account_id IS NULL AND u.account_id IS NOT NULL;

-- 3. Add site_id to device_extensions if missing, then backfill
ALTER TABLE device_extensions ADD COLUMN IF NOT EXISTS site_id UUID REFERENCES sites(id) ON DELETE SET NULL;

UPDATE device_extensions de
SET site_id = u.site_id
FROM users u
WHERE de.user_id = u.id AND de.site_id IS NULL AND u.site_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_device_extensions_site_id ON device_extensions(site_id);

-- 4. Backfill device_provision_logs.account_id from users
UPDATE device_provision_logs dpl
SET account_id = u.account_id
FROM users u
WHERE dpl.user_id = u.id AND dpl.account_id IS NULL AND u.account_id IS NOT NULL;

-- 5. Add site_id to device_provision_logs if missing, then backfill
ALTER TABLE device_provision_logs ADD COLUMN IF NOT EXISTS site_id UUID REFERENCES sites(id) ON DELETE SET NULL;

UPDATE device_provision_logs dpl
SET site_id = u.site_id
FROM users u
WHERE dpl.user_id = u.id AND dpl.site_id IS NULL AND u.site_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_device_provision_logs_site_id ON device_provision_logs(site_id);

-- 6. Backfill extensions.account_id and extensions.site_id (ensure completeness)
UPDATE extensions e
SET account_id = u.account_id
FROM users u
WHERE e.user_id = u.id AND e.account_id IS NULL AND u.account_id IS NOT NULL;

UPDATE extensions e
SET site_id = u.site_id
FROM users u
WHERE e.user_id = u.id AND e.site_id IS NULL AND u.site_id IS NOT NULL;

-- 7. Verification queries (check output — all should be 0)
DO $$
DECLARE
  cnt_devices INT;
  cnt_de INT;
  cnt_dpl INT;
  cnt_ext INT;
BEGIN
  SELECT COUNT(*) INTO cnt_devices FROM devices WHERE account_id IS NULL AND user_id IS NOT NULL;
  SELECT COUNT(*) INTO cnt_de FROM device_extensions WHERE account_id IS NULL AND user_id IS NOT NULL;
  SELECT COUNT(*) INTO cnt_dpl FROM device_provision_logs WHERE account_id IS NULL AND user_id IS NOT NULL;
  SELECT COUNT(*) INTO cnt_ext FROM extensions WHERE account_id IS NULL AND user_id IS NOT NULL;

  RAISE NOTICE 'Rows with NULL account_id — devices: %, device_extensions: %, device_provision_logs: %, extensions: %',
    cnt_devices, cnt_de, cnt_dpl, cnt_ext;
END $$;
