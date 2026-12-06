-- Asterisk Integration - Phase 3: Trunks (Step 1)
-- Runs against the SEPARATE local PostgreSQL database (wisecall_asterisk).
--
-- Mirrors the FreePBX 17 / VitalPBX trunk object model, but stored as clean typed
-- columns (consistent with our extensions/devices tables) rather than
-- FreePBX's key/value `pjsip` EAV table. One row = one PJSIP trunk. The generator turns
-- each row into the matching PJSIP objects (endpoint + aor [+ auth] [+ identify]
-- [+ registration]) exactly the way FreePBX generates them on disk.
--
-- Multi-tenant (VitalPBX-style): every row is scoped by tenant_id and the PJSIP object
-- name is globally prefixed "<tag>-<name>" so two tenants can both have a trunk named
-- "sip.us" on the shared box without colliding.
--
-- Two auth styles, exactly like FreePBX's "Authentication" + "Registration" toggles:
--   auth_mode='ip'       -> IP-based, no auth; inbound matched by a type=identify match.
--   auth_mode='userpass' -> credentials; endpoint gets outbound_auth + a type=auth object,
--                           and (when register='send') a type=registration object.
--
-- Secret column (auth_password) is stored encrypted via apps/backend/src/utils/crypto.js.

BEGIN;

CREATE TABLE IF NOT EXISTS trunks (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,                 -- trunk name (FreePBX "Trunk Name"), e.g. "sip.us"
  tech              TEXT NOT NULL DEFAULT 'pjsip', -- only pjsip supported
  sip_server        TEXT NOT NULL,                 -- provider host (FreePBX "SIP Server")
  sip_server_port   INTEGER NOT NULL DEFAULT 5060, -- FreePBX "SIP Server Port"
  auth_mode         TEXT NOT NULL DEFAULT 'ip',    -- 'ip' | 'userpass'
  auth_username     TEXT,                          -- when auth_mode='userpass'
  auth_password     TEXT,                          -- encrypted (aes-256-gcm); userpass only
  register          TEXT NOT NULL DEFAULT 'none',  -- 'none' | 'send' (FreePBX Registration Send/None)
  from_domain       TEXT,                          -- FreePBX advanced "From Domain"
  from_user         TEXT,                          -- FreePBX advanced "From User"
  match_hosts       TEXT,                          -- identify match (defaults to sip_server for IP trunks)
  codecs            TEXT NOT NULL DEFAULT 'ulaw,alaw,gsm,g726,g722',
  transport         TEXT,                          -- null => default; else udp|tcp|tls
  expiration        INTEGER NOT NULL DEFAULT 300,  -- registration expiry (FreePBX advanced)
  qualify_frequency INTEGER NOT NULL DEFAULT 60,
  max_channels      INTEGER,                       -- optional simultaneous-call cap (FreePBX "Maximum Channels")
  outbound_cid      TEXT,                          -- default outbound caller id for this trunk
  context           TEXT,                          -- inbound landing context; null => <prefix>from-trunk
  disabled          BOOLEAN NOT NULL DEFAULT false,
  extra             JSONB NOT NULL DEFAULT '{}'::jsonb, -- arbitrary PJSIP endpoint overrides
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);

CREATE INDEX IF NOT EXISTS idx_asterisk_trunks_tenant ON trunks(tenant_id);

COMMIT;
