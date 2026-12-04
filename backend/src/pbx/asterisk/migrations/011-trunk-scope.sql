-- Asterisk Integration - Phase 3b: system (box-level) trunks
--
-- Adds a `scope` dimension to the existing `trunks` table so ONE table + ONE generator
-- serve BOTH kinds of trunk:
--   scope='tenant'  -> per-tenant trunk (tenant_id set, server_id null) — the original model.
--   scope='system'  -> shared box-level trunk (server_id set, tenant_id null). The PJSIP
--                      object name is prefixed "sys-<name>" and inbound calls land in a
--                      shared "from-system-trunk" context (fanned out to tenants by DID via
--                      Inbound Routes in a later phase).
--
-- Idempotent (re-run safe): the setup-asterisk-db runner re-applies every migration on each
-- invocation and there is no migration-tracking table, so every statement here is guarded.

BEGIN;

-- 1) New columns + relax the tenant_id NOT NULL (system trunks have no tenant).
ALTER TABLE trunks ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'tenant';
ALTER TABLE trunks ADD COLUMN IF NOT EXISTS server_id UUID REFERENCES servers(id) ON DELETE CASCADE;
ALTER TABLE trunks ALTER COLUMN tenant_id DROP NOT NULL;

-- 2) Replace the old table-wide UNIQUE (tenant_id, name) with scope-aware partial indexes so
--    a tenant and the box can both own a trunk called "sip.us" without colliding.
ALTER TABLE trunks DROP CONSTRAINT IF EXISTS trunks_tenant_id_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_trunk_tenant_name ON trunks(tenant_id, name) WHERE scope = 'tenant';
CREATE UNIQUE INDEX IF NOT EXISTS uniq_trunk_system_name ON trunks(server_id, name) WHERE scope = 'system';
CREATE INDEX IF NOT EXISTS idx_asterisk_trunks_server ON trunks(server_id);

-- 3) Coherence: tenant trunks carry a tenant_id (no server_id); system trunks carry a
--    server_id (no tenant_id). Drop-then-add keeps it idempotent.
ALTER TABLE trunks DROP CONSTRAINT IF EXISTS trunks_scope_chk;
ALTER TABLE trunks ADD CONSTRAINT trunks_scope_chk CHECK (
  (scope = 'tenant' AND tenant_id IS NOT NULL AND server_id IS NULL) OR
  (scope = 'system' AND server_id IS NOT NULL AND tenant_id IS NULL)
);

-- 4) Association: which tenants may use which system trunk. Consumed by the per-tenant
--    Trunks UI + Outbound Routes in a later phase; defined now so the data model is complete.
CREATE TABLE IF NOT EXISTS tenant_trunk_access (
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trunk_id   UUID NOT NULL REFERENCES trunks(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, trunk_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_trunk_access_trunk ON tenant_trunk_access(trunk_id);

COMMIT;
