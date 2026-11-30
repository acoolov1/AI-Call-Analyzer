-- Asterisk Integration - Phase 2: Extensions (Step 1)
-- Runs against the SEPARATE local PostgreSQL database (wisecall_asterisk).
--
-- Model is FreePBX-inspired (a "user" row + a separate "device"/endpoint row) and
-- VitalPBX-style multi-tenant (every row is scoped by tenant_id; extension numbers are
-- unique PER TENANT, so t1003 and t1004 can both own extension 1000).
--
--   extensions -> the logical user/mailbox (the number people dial)
--   devices    -> the PJSIP endpoint/auth/aor that actually registers
--
-- Secret columns (sip_secret) are stored encrypted via backend/src/utils/crypto.js.

BEGIN;

-- The logical extension ("user" in FreePBX terms).
CREATE TABLE IF NOT EXISTS extensions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  extension         TEXT NOT NULL,                 -- dialed number, e.g. "1000"
  display_name      TEXT NOT NULL DEFAULT '',      -- caller-id name
  email             TEXT,
  outbound_cid      TEXT,                          -- external caller id override
  voicemail_enabled BOOLEAN NOT NULL DEFAULT false,
  status            TEXT NOT NULL DEFAULT 'active', -- active|disabled
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, extension)
);

CREATE INDEX IF NOT EXISTS idx_asterisk_extensions_tenant ON extensions(tenant_id);

-- The PJSIP endpoint/auth/aor that registers for an extension ("device" in FreePBX).
-- One device per extension for Step 1 (modelled 1:1 but kept separate so a single
-- extension can later own multiple devices: desk phone + webphone, hot-desking, etc.).
CREATE TABLE IF NOT EXISTS devices (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  extension_id  UUID NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  tech          TEXT NOT NULL DEFAULT 'pjsip',     -- only pjsip supported
  sip_username  TEXT NOT NULL,                     -- usually == extension
  sip_secret    TEXT NOT NULL,                     -- encrypted (aes-256-gcm)
  webrtc        BOOLEAN NOT NULL DEFAULT true,     -- webrtc=yes endpoint (browser phone)
  max_contacts  INTEGER NOT NULL DEFAULT 5,        -- allow multiple browser tabs
  codecs        TEXT NOT NULL DEFAULT 'opus,ulaw', -- disallow=all; allow=<this>
  transport     TEXT,                              -- null => let pjsip pick (wss/udp)
  extra         JSONB NOT NULL DEFAULT '{}'::jsonb,-- arbitrary PJSIP overrides
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, sip_username)
);

CREATE INDEX IF NOT EXISTS idx_asterisk_devices_tenant ON devices(tenant_id);
CREATE INDEX IF NOT EXISTS idx_asterisk_devices_extension ON devices(extension_id);

COMMIT;
