CREATE TABLE IF NOT EXISTS yealink_provisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  extension_id VARCHAR(20) NOT NULL,
  mac_address VARCHAR(12) NOT NULL UNIQUE,
  sip_port INTEGER NOT NULL DEFAULT 5060,
  transport_type INTEGER NOT NULL DEFAULT 0,
  line_key_1_enabled BOOLEAN NOT NULL DEFAULT true,
  line_key_2_enabled BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, extension_id)
);

CREATE INDEX IF NOT EXISTS idx_yealink_provisions_user
  ON yealink_provisions(user_id);

CREATE INDEX IF NOT EXISTS idx_yealink_provisions_mac
  ON yealink_provisions(mac_address);
