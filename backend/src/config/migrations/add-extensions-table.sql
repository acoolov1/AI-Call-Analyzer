-- Unified extensions cache + provisioning data (source of truth remains FreePBX)
-- This table replaces yealink_provisions over time.

CREATE TABLE IF NOT EXISTS extensions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  extension_id VARCHAR(20) NOT NULL,

  -- PBX cached fields (still sourced from FreePBX)
  name TEXT,
  outbound_cid TEXT,
  tech TEXT,
  dial TEXT,
  vm_enabled BOOLEAN,
  sip_secret TEXT,

  -- Provision fields (formerly yealink_provisions)
  mac_address VARCHAR(12) UNIQUE,
  -- IMPORTANT: keep these NULL unless a device is provisioned (mac_address set)
  sip_port INTEGER,
  transport_type INTEGER,
  line_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  web_password TEXT,
  device_model TEXT,

  -- Reconciliation marker (only delete after successful PBX refresh)
  last_seen_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE(user_id, extension_id)
);

CREATE INDEX IF NOT EXISTS idx_extensions_user
  ON extensions(user_id);

CREATE INDEX IF NOT EXISTS idx_extensions_user_extension
  ON extensions(user_id, extension_id);

CREATE INDEX IF NOT EXISTS idx_extensions_user_last_seen
  ON extensions(user_id, last_seen_at DESC);

-- Backfill provisioning data from yealink_provisions (if present).
-- PBX fields are left NULL until first PBX refresh.
DO $$
BEGIN
  IF to_regclass('public.yealink_provisions') IS NOT NULL THEN
    INSERT INTO extensions (
      user_id, extension_id,
      mac_address, sip_port, transport_type, line_keys, web_password, device_model,
      created_at, updated_at
    )
    SELECT
      yp.user_id,
      yp.extension_id,
      yp.mac_address,
      yp.sip_port AS sip_port,
      yp.transport_type AS transport_type,
      COALESCE(yp.line_keys, '[]'::jsonb) AS line_keys,
      yp.web_password,
      yp.device_model,
      COALESCE(yp.created_at, NOW()) AS created_at,
      COALESCE(yp.updated_at, NOW()) AS updated_at
    FROM yealink_provisions yp
    ON CONFLICT (user_id, extension_id) DO UPDATE SET
      mac_address = EXCLUDED.mac_address,
      sip_port = EXCLUDED.sip_port,
      transport_type = EXCLUDED.transport_type,
      line_keys = EXCLUDED.line_keys,
      web_password = EXCLUDED.web_password,
      device_model = COALESCE(EXCLUDED.device_model, extensions.device_model),
      updated_at = NOW();
  END IF;
END $$;

