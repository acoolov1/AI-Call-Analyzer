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

  static async listUserOverrides(userId, accountId) {
    const result = await query(
      `SELECT p.id AS permission_id, p.key, p.description, p.category, uo.granted
       FROM user_permission_overrides uo
       JOIN permissions p ON p.id = uo.permission_id
       WHERE uo.user_id = $1 AND uo.account_id = $2
       ORDER BY p.category, p.key`,
      [userId, accountId]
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
   * Upsert/delete a member's overrides in one account.
   * overrides = [{ permissionId, granted }]
   * If granted is null, the override is removed (inherit from role).
   */
  static async setUserOverrides(userId, accountId, overrides) {
    const toRemove = overrides.filter((o) => o.granted === null || o.granted === undefined);
    const toUpsert = overrides.filter((o) => o.granted !== null && o.granted !== undefined);

    if (toRemove.length > 0) {
      await query(
        `DELETE FROM user_permission_overrides
         WHERE user_id = $1 AND account_id = $2 AND permission_id = ANY($3::uuid[])`,
        [userId, accountId, toRemove.map((o) => o.permissionId)]
      );
    }

    for (const override of toUpsert) {
      await query(
        `INSERT INTO user_permission_overrides (user_id, account_id, permission_id, granted, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (user_id, account_id, permission_id)
         DO UPDATE SET granted = EXCLUDED.granted, updated_at = NOW()`,
        [userId, accountId, override.permissionId, override.granted]
      );
    }
  }

  /**
   * Effective permission keys: the role's grants, plus the user's overrides in `accountId`.
   * Platform staff pass no account and get their role's grants only.
   * @param {string} role
   * @param {{ userId?: string | null, accountId?: string | null }} [scope]
   */
  static async getEffectivePermissions(role, { userId = null, accountId = null } = {}) {
    const rolePerms = await query(
      `SELECT p.key
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role = $1`,
      [role]
    );
    const permSet = new Set(rolePerms.rows.map((r) => r.key));

    if (userId && accountId) {
      const overrides = await query(
        `SELECT p.key, uo.granted
         FROM user_permission_overrides uo
         JOIN permissions p ON p.id = uo.permission_id
         WHERE uo.user_id = $1 AND uo.account_id = $2`,
        [userId, accountId]
      );
      for (const override of overrides.rows) {
        if (override.granted) {
          permSet.add(override.key);
        } else {
          permSet.delete(override.key);
        }
      }
    }

    return [...permSet].sort();
  }
}
