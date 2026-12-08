import { query } from '../../config/database.ts';

export class Permission {
  static async listAll() {
    const result = await query(
      `SELECT id, key, description, category, created_at
       FROM permissions
       ORDER BY category, key`
    );
    return result.rows.map((row) => ({
      id: row.id,
      key: row.key,
      description: row.description,
      category: row.category,
      createdAt: row.created_at,
    }));
  }

  static async listByRole(role) {
    const result = await query(
      `SELECT p.id, p.key, p.description, p.category
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role = $1
       ORDER BY p.category, p.key`,
      [role]
    );
    return result.rows.map((row) => ({
      id: row.id,
      key: row.key,
      description: row.description,
      category: row.category,
    }));
  }

  /**
   * Fetch the full matrix: all permissions + which roles have each one.
   * Returns { permissions: [...], rolePermissions: { [role]: string[] } }
   */
  static async getFullMatrix() {
    const [allPerms, rolePermsResult] = await Promise.all([
      this.listAll(),
      query(
        `SELECT rp.role, p.key
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
         ORDER BY rp.role, p.key`
      ),
    ]);

    const rolePermissions = {};
    for (const row of rolePermsResult.rows) {
      if (!rolePermissions[row.role]) rolePermissions[row.role] = [];
      rolePermissions[row.role].push(row.key);
    }

    return { permissions: allPerms, rolePermissions };
  }

  /**
   * Replace a role's granted permissions with a new set of permission IDs.
   * super_admin cannot be modified.
   */
  static async setRolePermissions(role, permissionIds) {
    if (role === 'super_admin') {
      throw new Error('super_admin permissions cannot be modified');
    }

    await query('DELETE FROM role_permissions WHERE role = $1', [role]);

    if (permissionIds.length === 0) return;

    const values = permissionIds.map((_, i) => `($1, $${i + 2})`).join(', ');
    await query(
      `INSERT INTO role_permissions (role, permission_id)
       VALUES ${values}
       ON CONFLICT (role, permission_id) DO NOTHING`,
      [role, ...permissionIds]
    );
  }

  static async listUserOverrides(userId) {
    const result = await query(
      `SELECT p.id AS permission_id, p.key, p.description, p.category, uo.granted
       FROM user_permission_overrides uo
       JOIN permissions p ON p.id = uo.permission_id
       WHERE uo.user_id = $1
       ORDER BY p.category, p.key`,
      [userId]
    );
    return result.rows.map((row) => ({
      permissionId: row.permission_id,
      key: row.key,
      description: row.description,
      category: row.category,
      granted: row.granted,
    }));
  }

  /**
   * Upsert/delete user overrides.
   * overrides = [{ permissionId, granted }]
   * If granted is null, the override is removed (inherit from role).
   */
  static async setUserOverrides(userId, overrides) {
    const toRemove = overrides.filter((o) => o.granted === null || o.granted === undefined);
    const toUpsert = overrides.filter((o) => o.granted !== null && o.granted !== undefined);

    if (toRemove.length > 0) {
      const ids = toRemove.map((o) => o.permissionId);
      const placeholders = ids.map((_, i) => `$${i + 2}`).join(', ');
      await query(
        `DELETE FROM user_permission_overrides
         WHERE user_id = $1 AND permission_id IN (${placeholders})`,
        [userId, ...ids]
      );
    }

    for (const override of toUpsert) {
      await query(
        `INSERT INTO user_permission_overrides (user_id, permission_id, granted, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (user_id, permission_id)
         DO UPDATE SET granted = $3, updated_at = NOW()`,
        [userId, override.permissionId, override.granted]
      );
    }
  }

  /**
   * Get effective permissions for a user: role defaults + user overrides merged.
   * `activeRole` is the role resolved for the request (the platform role, or the role in the
   * active account); without it the stored users.role is used.
   * Returns an array of permission keys the user effectively has.
   * @param {string} userId
   * @param {string | null} [activeRole]
   */
  static async getEffectivePermissions(userId, activeRole = null) {
    let role = activeRole;
    if (!role) {
      const result = await query(
        `SELECT role FROM users WHERE id = $1`,
        [userId]
      );
      if (result.rows.length === 0) return [];
      role = result.rows[0].role || 'user';
    }

    const [rolePerms, overrides] = await Promise.all([
      query(
        `SELECT p.key
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
         WHERE rp.role = $1`,
        [role]
      ),
      query(
        `SELECT p.key, uo.granted
         FROM user_permission_overrides uo
         JOIN permissions p ON p.id = uo.permission_id
         WHERE uo.user_id = $1`,
        [userId]
      ),
    ]);

    const permSet = new Set(rolePerms.rows.map((r) => r.key));

    for (const override of overrides.rows) {
      if (override.granted) {
        permSet.add(override.key);
      } else {
        permSet.delete(override.key);
      }
    }

    return [...permSet].sort();
  }
}
