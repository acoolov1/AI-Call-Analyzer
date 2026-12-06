import { asteriskQuery } from '../db.js';

/**
 * Association layer over `tenant_trunk_access` — records which SYSTEM (box-level) trunks a
 * tenant is allowed to use. This is a pure grant table: granting/revoking does NOT touch
 * Asterisk config (system trunks already live in the box's global PJSIP namespace as
 * `sys-<name>`). Actual call routing that consumes these grants comes later with Outbound
 * Routes. One row = (tenant_id, trunk_id).
 */
export class TenantTrunkAccess {
  /** Grant a tenant access to a system trunk (idempotent). */
  static async grant(tenantId, trunkId) {
    await asteriskQuery(
      `INSERT INTO tenant_trunk_access (tenant_id, trunk_id)
       VALUES ($1, $2)
       ON CONFLICT (tenant_id, trunk_id) DO NOTHING`,
      [tenantId, trunkId]
    );
  }

  /** Revoke a tenant's access to a system trunk (idempotent). */
  static async revoke(tenantId, trunkId) {
    await asteriskQuery(
      `DELETE FROM tenant_trunk_access WHERE tenant_id = $1 AND trunk_id = $2`,
      [tenantId, trunkId]
    );
  }

  static async isConnected(tenantId, trunkId) {
    const res = await asteriskQuery(
      `SELECT 1 FROM tenant_trunk_access WHERE tenant_id = $1 AND trunk_id = $2 LIMIT 1`,
      [tenantId, trunkId]
    );
    return res.rows.length > 0;
  }

  /** The system trunk ids this tenant is connected to. */
  static async listTrunkIds(tenantId) {
    const res = await asteriskQuery(
      `SELECT trunk_id FROM tenant_trunk_access WHERE tenant_id = $1`,
      [tenantId]
    );
    return res.rows.map((r) => r.trunk_id);
  }
}
