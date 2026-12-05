-- Rename the hardware device web-login column: login -> web_login.
--
-- The column stores the device's web UI admin login. It is consumed only by Adtran ATA
-- provisioning (as the admin username); Yealink hardcodes the web admin user to "admin" and
-- AudioCodes does not use it. Renamed to match the UI label ("Web Login") and the camelCase
-- API field (webLogin), mirroring web_password / webPassword.
--
-- The migration runner re-applies every file, so this must be idempotent: only rename when the
-- old column still exists and the new one does not. On a fresh box (no hardware_devices table)
-- this is a no-op.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'asterisk' AND table_name = 'hardware_devices' AND column_name = 'login'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'asterisk' AND table_name = 'hardware_devices' AND column_name = 'web_login'
  ) THEN
    ALTER TABLE asterisk.hardware_devices RENAME COLUMN login TO web_login;
  END IF;
END $$;
