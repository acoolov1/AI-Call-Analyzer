-- A person has at most one extension in each tenant. Someone who belongs to several
-- accounts can hold an extension in each of them, so uniqueness is per tenant, not global.
DROP INDEX IF EXISTS asterisk.uq_asterisk_extensions_assigned_user;

CREATE UNIQUE INDEX IF NOT EXISTS uq_asterisk_extensions_tenant_assigned_user
  ON asterisk.extensions (tenant_id, assigned_user_id)
  WHERE assigned_user_id IS NOT NULL;
