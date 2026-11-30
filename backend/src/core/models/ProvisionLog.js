import { query } from '../../config/database.js';

export class ProvisionLog {
  static async create({ userId, macAddress, extensionId, remoteIp, status = 'success' }) {
    await query(
      `INSERT INTO provision_logs (user_id, mac_address, extension_id, remote_ip, status)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, macAddress, extensionId, remoteIp, status]
    );
  }

  static async findByUser(userId, { limit = 50, offset = 0 } = {}) {
    const result = await query(
      `SELECT * FROM provision_logs
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );
    return result.rows.map(this.mapRow);
  }

  static async countByUser(userId) {
    const result = await query(
      `SELECT COUNT(*)::int AS count FROM provision_logs WHERE user_id = $1`,
      [userId]
    );
    return result.rows[0].count;
  }

  static async findLatestByUser(userId) {
    const result = await query(
      `SELECT DISTINCT ON (extension_id) *
       FROM provision_logs
       WHERE user_id = $1
       ORDER BY extension_id, created_at DESC`,
      [userId]
    );
    return result.rows.map(this.mapRow);
  }

  static mapRow(row) {
    return {
      id: row.id,
      userId: row.user_id,
      macAddress: row.mac_address,
      extensionId: row.extension_id,
      remoteIp: row.remote_ip,
      status: row.status,
      createdAt: row.created_at?.toISOString(),
    };
  }
}
