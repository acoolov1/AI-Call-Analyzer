import { isDestinationType } from '@wisecall/types/catalog';
import { asteriskQuery } from '../db.js';

/**
 * Inbound route model for the Asterisk integration. One row = a DID (+ optional CallerID
 * match) landing on a destination (an extension, its mailbox or a ring group, by its number,
 * or hangup),
 * scoped per tenant. The generator
 * merges these as `exten => <did>[/<cid>]` entries into the tenant's trunk-landing contexts
 * (`[<prefix>from-trunk]` and the shared `[from-system-trunk]`) — Asterisk merges same-named
 * contexts across files, so specific DIDs win over the trunk generator's catch-all.
 *
 * DB is the source of truth — clean typed rows in the separate wisecall_asterisk DB.
 */

function mapRoute(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    did: row.did,
    cid: row.cid || '',
    description: row.description || '',
    destType: row.dest_type,
    destValue: row.dest_value || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT = `
  SELECT id, tenant_id, did, cid, description, dest_type, dest_value, created_at, updated_at
  FROM inbound_routes
`;

function toColumns(input, { partial = false } = {}) {
  const cols = {};
  const set = (k, v) => { cols[k] = v; };
  if (input.did !== undefined) set('did', String(input.did).trim());
  if (input.cid !== undefined) set('cid', String(input.cid || '').trim());
  if (input.description !== undefined) set('description', String(input.description || '').trim());
  if (input.destType !== undefined) {
    const t = String(input.destType).trim().toLowerCase();
    set('dest_type', isDestinationType(t) ? t : 'extension');
  }
  if (input.destValue !== undefined) set('dest_value', String(input.destValue || '').trim());
  if (!partial) {
    if (cols.cid === undefined) set('cid', '');
    if (cols.description === undefined) set('description', '');
    if (cols.dest_type === undefined) set('dest_type', 'extension');
    if (cols.dest_value === undefined) set('dest_value', '');
  }
  return cols;
}

export class AsteriskInboundRoute {
  static async listByTenant(tenantId) {
    const res = await asteriskQuery(`${SELECT} WHERE tenant_id = $1 ORDER BY did ASC, cid ASC`, [tenantId]);
    return res.rows.map(mapRoute);
  }

  static async getById(id) {
    const res = await asteriskQuery(`${SELECT} WHERE id = $1`, [id]);
    return res.rows.length ? mapRoute(res.rows[0]) : null;
  }

  static async existsInTenant(tenantId, did, cid, { excludeId = null } = {}) {
    const params = [tenantId, String(did).trim(), String(cid || '').trim()];
    let sql = `SELECT 1 FROM inbound_routes WHERE tenant_id = $1 AND did = $2 AND cid = $3`;
    if (excludeId) { params.push(excludeId); sql += ` AND id <> $4`; }
    const res = await asteriskQuery(`${sql} LIMIT 1`, params);
    return res.rows.length > 0;
  }

  /**
   * Cross-tenant DID collision check on a shared server: two tenants must not claim the same
   * DID because inbound DIDs merge into the shared `[from-system-trunk]` context. Returns the
   * other tenant's id if a different tenant on `serverId` already owns `did`.
   */
  static async didOwnerOnServer(serverId, did, { excludeTenantId = null } = {}) {
    const params = [serverId, String(did).trim()];
    let sql = `
      SELECT ir.tenant_id
        FROM inbound_routes ir
        JOIN tenants t ON t.id = ir.tenant_id
       WHERE t.server_id = $1 AND ir.did = $2`;
    if (excludeTenantId) { params.push(excludeTenantId); sql += ` AND ir.tenant_id <> $3`; }
    const res = await asteriskQuery(`${sql} LIMIT 1`, params);
    return res.rows.length ? res.rows[0].tenant_id : null;
  }

  /** Every route on any tenant of `serverId` (inbound DIDs share the box's system trunks). */
  static async listOnServer(serverId) {
    const res = await asteriskQuery(
      `SELECT ir.id, ir.tenant_id, ir.did, ir.cid, ir.description, ir.dest_type, ir.dest_value, ir.created_at, ir.updated_at
         FROM inbound_routes ir
         JOIN tenants t ON t.id = ir.tenant_id
        WHERE t.server_id = $1`,
      [serverId]
    );
    return res.rows.map(mapRoute);
  }

  /** Routes in the tenant that send calls to `destValue` (an extension or ring group number) as one of `destTypes`. */
  static async listByDestination(tenantId, destTypes, destValue) {
    const res = await asteriskQuery(
      `${SELECT} WHERE tenant_id = $1 AND dest_type = ANY($2::text[]) AND dest_value = $3 ORDER BY did ASC, cid ASC`,
      [tenantId, destTypes, String(destValue).trim()]
    );
    return res.rows.map(mapRoute);
  }

  static async create(input) {
    const cols = toColumns({ ...input }, { partial: false });
    cols.tenant_id = input.tenantId;
    const keys = Object.keys(cols);
    const placeholders = keys.map((_, i) => `$${i + 1}`);
    const values = keys.map((k) => cols[k]);
    const res = await asteriskQuery(
      `INSERT INTO inbound_routes (${keys.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING id`,
      values
    );
    return AsteriskInboundRoute.getById(res.rows[0].id);
  }

  static async update(id, input) {
    const cols = toColumns(input, { partial: true });
    const keys = Object.keys(cols);
    if (!keys.length) return AsteriskInboundRoute.getById(id);
    const sets = keys.map((k, i) => `${k} = $${i + 1}`);
    const values = keys.map((k) => cols[k]);
    values.push(id);
    await asteriskQuery(
      `UPDATE inbound_routes SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${values.length}`,
      values
    );
    return AsteriskInboundRoute.getById(id);
  }

  static async remove(id) {
    await asteriskQuery(`DELETE FROM inbound_routes WHERE id = $1`, [id]);
  }
}
