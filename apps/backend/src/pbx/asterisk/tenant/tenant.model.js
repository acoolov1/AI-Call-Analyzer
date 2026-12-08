import { asteriskQuery } from '../db.js';

const COLUMNS = `id, account_id, server_id, tenant_code, domain, context_prefix, tenant_id_tag,
  limits, status, created_at, updated_at`;

function toPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    accountId: row.account_id,
    serverId: row.server_id,
    tenantCode: row.tenant_code,
    domain: row.domain,
    contextPrefix: row.context_prefix,
    tenantIdTag: row.tenant_id_tag,
    limits: row.limits || {},
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class AsteriskTenant {
  /** Raw active tenant row for provider routing (status != disabled). */
  static async findActiveByAccountId(accountId) {
    const res = await asteriskQuery(
      `SELECT ${COLUMNS} FROM tenants WHERE account_id = $1 AND status <> 'disabled' LIMIT 1`,
      [accountId]
    );
    return res.rows.length ? toPublic(res.rows[0]) : null;
  }

  static async findByAccountId(accountId) {
    const res = await asteriskQuery(
      `SELECT ${COLUMNS} FROM tenants WHERE account_id = $1 LIMIT 1`,
      [accountId]
    );
    return res.rows.length ? toPublic(res.rows[0]) : null;
  }

  static async getById(id) {
    const res = await asteriskQuery(`SELECT ${COLUMNS} FROM tenants WHERE id = $1`, [id]);
    return res.rows.length ? toPublic(res.rows[0]) : null;
  }

  /** Tenant code, status and server name per account, for the console accounts list. */
  static async listSummariesByAccountIds(accountIds) {
    if (!accountIds.length) return [];
    const res = await asteriskQuery(
      `SELECT t.account_id, t.tenant_code, t.status, s.name AS server_name
       FROM tenants t
       LEFT JOIN servers s ON s.id = t.server_id
       WHERE t.account_id = ANY($1::uuid[])`,
      [accountIds]
    );
    return res.rows.map((row) => ({
      accountId: row.account_id,
      tenantCode: row.tenant_code,
      status: row.status,
      serverName: row.server_name || null,
    }));
  }

  static async listByServer(serverId) {
    const res = await asteriskQuery(
      `SELECT ${COLUMNS} FROM tenants WHERE server_id = $1 ORDER BY tenant_code ASC`,
      [serverId]
    );
    return res.rows.map(toPublic);
  }

  static async countActiveByServer(serverId) {
    const res = await asteriskQuery(
      `SELECT COUNT(*)::int AS cnt FROM tenants WHERE server_id = $1 AND status <> 'disabled'`,
      [serverId]
    );
    return res.rows[0].cnt;
  }

  /**
   * Count ALL tenants on a server regardless of status. Mirrors the `tenants.server_id`
   * FK (ON DELETE RESTRICT): any leftover tenant row — disabled included — blocks a server
   * delete, so the delete guard uses this to fail with a clean message instead of a raw FK
   * error.
   */
  static async countByServer(serverId) {
    const res = await asteriskQuery(
      `SELECT COUNT(*)::int AS cnt FROM tenants WHERE server_id = $1`,
      [serverId]
    );
    return res.rows[0].cnt;
  }

  static async create(input) {
    const res = await asteriskQuery(
      `INSERT INTO tenants
        (account_id, server_id, tenant_code, domain, context_prefix, tenant_id_tag, limits, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
       RETURNING ${COLUMNS}`,
      [
        input.accountId,
        input.serverId,
        input.tenantCode,
        input.domain,
        input.contextPrefix,
        input.tenantIdTag,
        JSON.stringify(input.limits || {}),
        input.status || 'provisioning',
      ]
    );
    return toPublic(res.rows[0]);
  }

  static async setStatus(id, status) {
    const res = await asteriskQuery(
      `UPDATE tenants SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, status]
    );
    return res.rows.length ? toPublic(res.rows[0]) : null;
  }

  static async update(id, patch) {
    const current = await asteriskQuery(`SELECT ${COLUMNS} FROM tenants WHERE id = $1`, [id]);
    if (!current.rows.length) return null;
    const row = current.rows[0];
    const limits = patch.limits !== undefined ? JSON.stringify(patch.limits) : JSON.stringify(row.limits || {});
    const res = await asteriskQuery(
      `UPDATE tenants SET limits = $2::jsonb, status = $3, updated_at = NOW()
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, limits, patch.status ?? row.status]
    );
    return toPublic(res.rows[0]);
  }

  static async remove(id) {
    await asteriskQuery(`DELETE FROM tenants WHERE id = $1`, [id]);
  }
}
