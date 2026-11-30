-- Asterisk Integration - Phase 1 schema
-- This runs against the SEPARATE local PostgreSQL database (wisecall_asterisk),
-- never against the Supabase-backed core/FreePBX database.
--
-- Notes:
--   * account_id is a LOGICAL reference to accounts.id in the core (Supabase) DB.
--     There is intentionally no cross-database foreign key; integrity is enforced
--     in the application layer.
--   * Secret columns (ssh_private_key, ami_secret, ari_password, ssh_passphrase)
--     store values encrypted via backend/src/utils/crypto.js (aes-256-gcm).

BEGIN;

-- Asterisk server fleet registry. One row per managed Asterisk box.
CREATE TABLE IF NOT EXISTS servers (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name             TEXT NOT NULL,
  ssh_host         TEXT NOT NULL,
  ssh_port         INTEGER NOT NULL DEFAULT 22,
  ssh_username     TEXT NOT NULL DEFAULT 'root',
  ssh_private_key  TEXT,            -- encrypted
  ssh_passphrase   TEXT,            -- encrypted
  ami_host         TEXT,            -- defaults to ssh_host when null
  ami_port         INTEGER NOT NULL DEFAULT 5038,
  ami_username     TEXT,
  ami_secret       TEXT,            -- encrypted
  ari_port         INTEGER NOT NULL DEFAULT 8088,
  ari_username     TEXT,
  ari_password     TEXT,            -- encrypted
  base_domain      TEXT NOT NULL DEFAULT 'pbx.wisecall.co',
  asterisk_version TEXT,            -- detected at provision/health (e.g. "22.12.0")
  target_version   TEXT NOT NULL DEFAULT '22',  -- pinned version to install
  max_tenants      INTEGER NOT NULL DEFAULT 50,
  status           TEXT NOT NULL DEFAULT 'registered',  -- registered|provisioning|online|error
  last_health      JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_health_at   TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_asterisk_servers_status ON servers(status);

-- Sequence used to mint stable, immutable tenant codes (t1001, t1002, ...).
CREATE SEQUENCE IF NOT EXISTS tenant_code_seq START WITH 1001;

-- Per-account tenant placement + identity. An account is considered an "Asterisk"
-- account (vs FreePBX) when it has an active row here.
CREATE TABLE IF NOT EXISTS tenants (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL,                 -- logical ref to core accounts.id
  server_id      UUID NOT NULL REFERENCES servers(id) ON DELETE RESTRICT,
  tenant_code    TEXT NOT NULL UNIQUE,          -- e.g. t1001
  domain         TEXT NOT NULL,                 -- e.g. t1001.pbx.wisecall.co
  context_prefix TEXT NOT NULL,                 -- e.g. t1001
  tenant_id_tag  TEXT NOT NULL,                 -- value for pjsip endpoint tenantid=
  limits         JSONB NOT NULL DEFAULT '{}'::jsonb,  -- max_extensions, max_concurrent_calls, ...
  status         TEXT NOT NULL DEFAULT 'provisioning', -- provisioning|active|disabled|error
  provisioned_at TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id)
);

CREATE INDEX IF NOT EXISTS idx_asterisk_tenants_account ON tenants(account_id);
CREATE INDEX IF NOT EXISTS idx_asterisk_tenants_server ON tenants(server_id);
CREATE INDEX IF NOT EXISTS idx_asterisk_tenants_status ON tenants(status);

COMMIT;
