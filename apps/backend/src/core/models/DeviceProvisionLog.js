import { query } from '../../config/database.ts';

export class DeviceProvisionLog {
  static async create({ userId, accountId = null, siteId = null, deviceId = null, mac, remoteIp = '', status, extensions = [] }) {
    const safeMac = String(mac || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
    const safeExtensions = Array.isArray(extensions)
      ? extensions.map((x) => String(x || '').trim()).filter(Boolean)
      : [];

    await query(
      `INSERT INTO device_provision_logs (user_id, account_id, site_id, device_id, mac, remote_ip, status, extensions, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NOW())`,
      [userId || null, accountId, siteId, deviceId, safeMac, remoteIp || '', String(status || 'error'), JSON.stringify(safeExtensions)]
    );
  }

  static async listByUser(userId, { limit = 50, offset = 0 } = {}) {
    const safeLimit = Math.min(Number(limit) || 50, 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    const result = await query(
      `SELECT *
       FROM device_provision_logs
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, safeLimit, safeOffset]
    );
    return result.rows.map(this.mapRow);
  }

  static async countByUser(userId) {
    const result = await query(
      `SELECT COUNT(*)::int AS count FROM device_provision_logs WHERE user_id = $1`,
      [userId]
    );
    return result.rows?.[0]?.count ?? 0;
  }

  static async listByAccount(accountId, { limit = 50, offset = 0 } = {}) {
    const safeLimit = Math.min(Number(limit) || 50, 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    const result = await query(
      `SELECT *
       FROM device_provision_logs
       WHERE account_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [accountId, safeLimit, safeOffset]
    );
    return result.rows.map(this.mapRow);
  }

  static async countByAccount(accountId) {
    const result = await query(
      `SELECT COUNT(*)::int AS count FROM device_provision_logs WHERE account_id = $1`,
      [accountId]
    );
    return result.rows?.[0]?.count ?? 0;
  }

  static async findLatestByDeviceIds(deviceIds) {
    const ids = Array.isArray(deviceIds) ? deviceIds.map(String).filter(Boolean) : [];
    if (!ids.length) return new Map();
    const result = await query(
      `SELECT DISTINCT ON (device_id) *
       FROM device_provision_logs
       WHERE device_id = ANY($1::uuid[])
       ORDER BY device_id, created_at DESC`,
      [ids]
    );
    const map = new Map();
    for (const r of result.rows) {
      map.set(String(r.device_id), this.mapRow(r));
    }
    return map;
  }

  static async findLatestByUserGroupedByExtNumber(userId) {
    const result = await query(
      `
      SELECT DISTINCT ON (ext_number)
        ext_number,
        status,
        remote_ip,
        created_at
      FROM (
        SELECT
          jsonb_array_elements_text(extensions) AS ext_number,
          status,
          remote_ip,
          created_at
        FROM device_provision_logs
        WHERE user_id = $1
      ) x
      ORDER BY ext_number, created_at DESC
      `,
      [userId]
    );

    const map = new Map();
    for (const r of result.rows) {
      map.set(String(r.ext_number), {
        status: r.status,
        remoteIp: r.remote_ip,
        createdAt: r.created_at ? r.created_at.toISOString() : null,
      });
    }
    return map;
  }

  static async findLatestByAccountGroupedByExtNumber(accountId) {
    const result = await query(
      `
      SELECT DISTINCT ON (ext_number)
        ext_number,
        status,
        remote_ip,
        created_at
      FROM (
        SELECT
          jsonb_array_elements_text(extensions) AS ext_number,
          status,
          remote_ip,
          created_at
        FROM device_provision_logs
        WHERE account_id = $1
      ) x
      ORDER BY ext_number, created_at DESC
      `,
      [accountId]
    );

    const map = new Map();
    for (const r of result.rows) {
      map.set(String(r.ext_number), {
        status: r.status,
        remoteIp: r.remote_ip,
        createdAt: r.created_at ? r.created_at.toISOString() : null,
      });
    }
    return map;
  }

  static mapRow(row) {
    return {
      id: row.id,
      userId: row.user_id,
      deviceId: row.device_id,
      mac: row.mac,
      remoteIp: row.remote_ip || '',
      status: row.status,
      extensions: Array.isArray(row.extensions) ? row.extensions : [],
      createdAt: row.created_at ? row.created_at.toISOString() : null,
    };
  }
}

