import { query } from '../../config/database.js';

export class UserExtension {
  static async assign(userId, extensionId) {
    const result = await query(
      `INSERT INTO user_extensions (user_id, extension_id, is_primary, created_at, updated_at)
       VALUES ($1, $2, true, NOW(), NOW())
       ON CONFLICT (extension_id) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         is_primary = true,
         updated_at = NOW()
       RETURNING *`,
      [userId, extensionId]
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  static async unassign(userId, extensionId) {
    const result = await query(
      `DELETE FROM user_extensions WHERE user_id = $1 AND extension_id = $2 RETURNING *`,
      [userId, extensionId]
    );
    return result.rowCount > 0;
  }

  static async clearForExtension(extensionId) {
    const result = await query(
      `DELETE FROM user_extensions WHERE extension_id = $1 RETURNING *`,
      [extensionId]
    );
    return result.rowCount > 0;
  }

  static async listByExtension(extensionId) {
    const result = await query(
      `SELECT ue.*, u.email, u.first_name, u.last_name
       FROM user_extensions ue
       JOIN users u ON u.id = ue.user_id
       WHERE ue.extension_id = $1
       ORDER BY ue.is_primary DESC, u.first_name ASC
       LIMIT 1`,
      [extensionId]
    );
    return result.rows.map(this.mapRowWithUser);
  }

  static async listByUser(userId) {
    const result = await query(
      `SELECT ue.*, e.ext_number, e.name AS ext_name
       FROM user_extensions ue
       JOIN extensions e ON e.id = ue.extension_id
       WHERE ue.user_id = $1
       ORDER BY e.ext_number ASC`,
      [userId]
    );
    return result.rows.map((r) => ({
      ...this.mapRow(r),
      extNumber: r.ext_number,
      extName: r.ext_name || null,
    }));
  }

  static async listByAccount(accountId) {
    const result = await query(
      `SELECT ue.*, u.email, u.first_name, u.last_name, e.ext_number
       FROM user_extensions ue
       JOIN users u ON u.id = ue.user_id
       JOIN extensions e ON e.id = ue.extension_id
       WHERE e.account_id = $1
       ORDER BY e.ext_number ASC, ue.is_primary DESC`,
      [accountId]
    );
    return result.rows.map((r) => ({
      ...this.mapRowWithUser(r),
      extNumber: r.ext_number,
    }));
  }

  static async findPrimaryForExtension(extensionId) {
    const result = await query(
      `SELECT ue.*, u.email, u.first_name, u.last_name
       FROM user_extensions ue
       JOIN users u ON u.id = ue.user_id
       WHERE ue.extension_id = $1
       ORDER BY ue.is_primary DESC, u.first_name ASC
       LIMIT 1`,
      [extensionId]
    );
    return result.rows.length ? this.mapRowWithUser(result.rows[0]) : null;
  }

  static mapRow(row) {
    return {
      userId: row.user_id,
      extensionId: row.extension_id,
      isPrimary: row.is_primary === true,
      createdAt: row.created_at ? row.created_at.toISOString() : null,
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    };
  }

  static mapRowWithUser(row) {
    return {
      ...this.mapRow(row),
      email: row.email || '',
      firstName: row.first_name || '',
      lastName: row.last_name || '',
    };
  }
}
