-- Rename hardware_devices.login -> web_login. Guarded so re-runs are a no-op.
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
