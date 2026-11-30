-- Split device/provisioning data out of extensions into:
-- - devices
-- - device_extensions (many-to-many, ordered accounts)
-- - device_provision_logs (device-centric logs)
--
-- Also renames extensions.extension_id -> extensions.ext_number and removes device/provision columns from extensions.

-- 1) Rename extension_id -> ext_number (if needed)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'extensions'
      AND column_name = 'extension_id'
  ) AND NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'extensions'
      AND column_name = 'ext_number'
  ) THEN
    ALTER TABLE extensions RENAME COLUMN extension_id TO ext_number;
  END IF;
END $$;

-- Helpful index for FK lookups and fast joins (safe even if UNIQUE constraint already exists)
CREATE UNIQUE INDEX IF NOT EXISTS idx_extensions_user_ext_number_unique
  ON extensions(user_id, ext_number);

-- Replace old non-unique index name if present (from add-extensions-table.sql)
DROP INDEX IF EXISTS idx_extensions_user_extension;
CREATE INDEX IF NOT EXISTS idx_extensions_user_ext_number
  ON extensions(user_id, ext_number);

-- 2) Create devices table (device/provision settings live here)
CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  mac VARCHAR(12) NOT NULL UNIQUE,
  model TEXT,

  sip_port INTEGER,
  transport_type INTEGER,
  line_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  web_password TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_devices_user
  ON devices(user_id);
CREATE INDEX IF NOT EXISTS idx_devices_user_created
  ON devices(user_id, created_at DESC);

-- 3) Create device_extensions join table (many-to-many, ordered accounts)
CREATE TABLE IF NOT EXISTS device_extensions (
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ext_number VARCHAR(20) NOT NULL,
  account_index INTEGER NOT NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (device_id, ext_number),
  UNIQUE (device_id, account_index),
  FOREIGN KEY (user_id, ext_number) REFERENCES extensions(user_id, ext_number) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_device_extensions_user_ext
  ON device_extensions(user_id, ext_number);
CREATE INDEX IF NOT EXISTS idx_device_extensions_device
  ON device_extensions(device_id, account_index);

-- 4) Create device-centric provisioning logs
CREATE TABLE IF NOT EXISTS device_provision_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id UUID REFERENCES devices(id) ON DELETE SET NULL,

  mac VARCHAR(12) NOT NULL,
  remote_ip TEXT,
  status TEXT NOT NULL,
  extensions JSONB NOT NULL DEFAULT '[]'::jsonb,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_provision_logs_user_created
  ON device_provision_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_provision_logs_device_created
  ON device_provision_logs(device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_provision_logs_mac
  ON device_provision_logs(mac);

-- 5) Migrate existing provisioning data from extensions -> devices + device_extensions
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'extensions'
      AND column_name = 'mac_address'
  ) THEN
    WITH src AS (
      SELECT
        user_id,
        ext_number,
        mac_address,
        device_model,
        sip_port,
        transport_type,
        web_password,
        line_keys
      FROM extensions
      WHERE mac_address IS NOT NULL AND mac_address <> ''
    ),
    ins AS (
      INSERT INTO devices (user_id, mac, model, sip_port, transport_type, web_password, line_keys, created_at, updated_at)
      SELECT
        user_id,
        mac_address,
        device_model,
        sip_port,
        transport_type,
        web_password,
        COALESCE(line_keys, '[]'::jsonb),
        NOW(),
        NOW()
      FROM src
      ON CONFLICT (mac) DO UPDATE SET
        model = COALESCE(EXCLUDED.model, devices.model),
        sip_port = COALESCE(EXCLUDED.sip_port, devices.sip_port),
        transport_type = COALESCE(EXCLUDED.transport_type, devices.transport_type),
        web_password = COALESCE(EXCLUDED.web_password, devices.web_password),
        line_keys = COALESCE(EXCLUDED.line_keys, devices.line_keys),
        updated_at = NOW()
      RETURNING id, mac
    )
    INSERT INTO device_extensions (device_id, user_id, ext_number, account_index, created_at, updated_at)
    SELECT
      ins.id,
      src.user_id,
      src.ext_number,
      1,
      NOW(),
      NOW()
    FROM src
    JOIN ins ON ins.mac = src.mac_address
    ON CONFLICT (device_id, ext_number) DO UPDATE SET
      account_index = EXCLUDED.account_index,
      updated_at = NOW();
  END IF;
END $$;

-- 6) Drop device/provision columns from extensions (if they exist)
ALTER TABLE extensions
  DROP COLUMN IF EXISTS mac_address,
  DROP COLUMN IF EXISTS sip_port,
  DROP COLUMN IF EXISTS transport_type,
  DROP COLUMN IF EXISTS line_keys,
  DROP COLUMN IF EXISTS web_password,
  DROP COLUMN IF EXISTS device_model;

