-- Asterisk Integration - Phase 4: Inbound/Outbound Routes + Class of Service.
-- Runs against the `asterisk` schema of the local wisecall database.
--
-- DB is the source of truth; the route.generator turns these rows into native Asterisk
-- dialplan (per-route contexts, per-class include contexts, and inbound DID entries in the
-- trunk landing contexts) pushed to the box and reloaded -- no PHP/GraphQL/fwconsole.
--
-- MULTI-TENANCY / CLASS OF SERVICE (multi-tenant): instead of the standard per-pattern
-- CallerID trick, an extension belongs to a Class of Service (a dialplan context that
-- `include`s the base internal context plus the outbound routes the class allows). Tenant
-- isolation is the existing context prefix; CoS layers per-extension outbound permissions.
--
-- Idempotent (re-run safe): the setup-asterisk-db runner re-applies every migration on each
-- invocation and there is no migration-tracking table, so every statement here is guarded.

BEGIN;

-- ===== Outbound routes =====
CREATE TABLE IF NOT EXISTS outbound_routes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,                       -- "Route Name" (unique per tenant)
  outbound_cid  TEXT,                                -- per-route caller id override; null = keep
  seq           INTEGER NOT NULL DEFAULT 0,          -- ordering / pattern precedence
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);
CREATE INDEX IF NOT EXISTS idx_asterisk_outbound_routes_tenant ON outbound_routes(tenant_id);

-- One dial pattern row = prepend / prefix / match pattern (standard model, native Asterisk:
-- exten => _<prefix><match>, Dial(PJSIP/<prepend>${EXTEN:<len(prefix)>}@<trunk>)). No CID
-- column here: per-extension permissions are handled by Class of Service, not CallerID.
CREATE TABLE IF NOT EXISTS outbound_route_patterns (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id      UUID NOT NULL REFERENCES outbound_routes(id) ON DELETE CASCADE,
  prepend       TEXT NOT NULL DEFAULT '',
  prefix        TEXT NOT NULL DEFAULT '',
  match_pattern TEXT NOT NULL,
  seq           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_asterisk_outbound_patterns_route ON outbound_route_patterns(route_id);

-- Ordered trunk list for a route (seq = failover priority). trunk_id may be a tenant trunk
-- or a connected system trunk; the generator resolves the right PJSIP object name by scope.
CREATE TABLE IF NOT EXISTS outbound_route_trunks (
  route_id      UUID NOT NULL REFERENCES outbound_routes(id) ON DELETE CASCADE,
  trunk_id      UUID NOT NULL REFERENCES trunks(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (route_id, trunk_id)
);
CREATE INDEX IF NOT EXISTS idx_asterisk_outbound_trunks_route ON outbound_route_trunks(route_id);

-- ===== Classes of Service =====
CREATE TABLE IF NOT EXISTS classes_of_service (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL,                       -- context suffix: <prefix>cos-<slug>
  is_default    BOOLEAN NOT NULL DEFAULT false,      -- default class allows ALL routes
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_asterisk_cos_tenant ON classes_of_service(tenant_id);
-- At most one default class per tenant.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_cos_default_per_tenant ON classes_of_service(tenant_id) WHERE is_default;

-- Which outbound routes a (non-default) class allows, ordered. The default class ignores
-- this table and includes every route the tenant has.
CREATE TABLE IF NOT EXISTS class_of_service_routes (
  cos_id        UUID NOT NULL REFERENCES classes_of_service(id) ON DELETE CASCADE,
  route_id      UUID NOT NULL REFERENCES outbound_routes(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (cos_id, route_id)
);
CREATE INDEX IF NOT EXISTS idx_asterisk_cos_routes_cos ON class_of_service_routes(cos_id);

-- ===== Inbound routes =====
CREATE TABLE IF NOT EXISTS inbound_routes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  did           TEXT NOT NULL,                        -- DID number the provider delivers
  cid           TEXT NOT NULL DEFAULT '',             -- optional caller-id match ('' = any)
  description   TEXT NOT NULL DEFAULT '',
  dest_type     TEXT NOT NULL DEFAULT 'extension',    -- 'extension' | 'hangup'
  dest_value    TEXT NOT NULL DEFAULT '',             -- extension number when dest_type='extension'
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, did, cid),
  CONSTRAINT inbound_routes_dest_type_chk CHECK (dest_type IN ('extension', 'hangup'))
);
CREATE INDEX IF NOT EXISTS idx_asterisk_inbound_routes_tenant ON inbound_routes(tenant_id);

-- ===== Extension -> Class of Service link =====
-- Null => the tenant's default class at generation time (so nothing breaks).
ALTER TABLE extensions ADD COLUMN IF NOT EXISTS cos_id UUID REFERENCES classes_of_service(id) ON DELETE SET NULL;

-- ===== Default-class backfill: one default class per existing tenant =====
INSERT INTO classes_of_service (tenant_id, name, slug, is_default)
SELECT t.id, 'Default', 'default', true
FROM tenants t
WHERE NOT EXISTS (
  SELECT 1 FROM classes_of_service c WHERE c.tenant_id = t.id AND c.is_default
);

COMMIT;
