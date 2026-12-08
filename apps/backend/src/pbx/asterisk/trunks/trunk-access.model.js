import { asteriskQuery } from '../db.js';

/**
 * Association layer over `tenant_trunk_access` — records which SYSTEM (box-level) trunks a
 * tenant is allowed to use. System trunks already live in the box's global PJSIP namespace
 * as `sys-<name>`; a grant only lets the tenant's outbound routes dial one, so revoking a
 * grant (or renaming/removing the trunk) means re-applying the tenant's config.
 * One row = (tenant_id, trunk_id).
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

  /** The tenants connected to a system trunk. */
  static async listTenantIds(trunkId) {
    const res = await asteriskQuery(
      `SELECT tenant_id FROM tenant_trunk_access WHERE trunk_id = $1`,
      [trunkId]
    );
    return res.rows.map((r) => r.tenant_id);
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
