import { getPool } from '../../config/database.ts';
import { User } from '../models/User.js';
import { BadRequestError } from '../../utils/errors.ts';
import { logger } from '../../utils/logger.ts';
import { unassignUserExtensions } from './extension-assignments.js';

export class UserLifecycleService {
  /**
   * Permanently delete a user. Memberships, permission overrides, portal invitations and
   * password-reset tokens go with the users row (ON DELETE CASCADE); their extensions are
   * unassigned. An account's owner can't be deleted until ownership is transferred.
   */
  static async deleteUser(userId, { deletedByUserId = null } = {}) {
    const user = await User.findById(userId);

    if (user.platformRole === 'super_admin') {
      throw new BadRequestError('You cannot delete a Super Admin account');
    }

    const pool = getPool();
    const owned = await pool.query(
      `SELECT a.name
       FROM user_account_memberships m
       JOIN accounts a ON a.id = m.account_id
       WHERE m.user_id = $1 AND m.role = 'account_owner'
       ORDER BY a.name`,
      [userId]
    );
    if (owned.rows.length > 0) {
      const names = owned.rows.map((row) => row.name).join(', ');
      throw new BadRequestError(`${user.email} owns ${names}. Transfer ownership or delete the account first.`);
    }

    const client = await pool.connect();
    let deletedCounts;
    try {
      await client.query('BEGIN');
      const counts = await client.query(
        `SELECT
           (SELECT COUNT(*) FROM user_account_memberships WHERE user_id = $1)::int AS memberships,
           (SELECT COUNT(*) FROM user_permission_overrides WHERE user_id = $1)::int AS permission_overrides,
           (SELECT COUNT(*) FROM user_portal_invitations WHERE user_id = $1)::int AS portal_invitations`,
        [userId]
      );
      const extensionsUnassigned = await unassignUserExtensions(client, userId);
      await client.query('DELETE FROM users WHERE id = $1', [userId]);
      await client.query('COMMIT');

      deletedCounts = {
        memberships: counts.rows[0].memberships,
        permissionOverrides: counts.rows[0].permission_overrides,
        portalInvitations: counts.rows[0].portal_invitations,
        extensionsUnassigned,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    logger.info({ userId, email: user.email, deletedByUserId, deletedCounts }, 'User deleted');
    return { userId, email: user.email, deletedCounts };
  }
}
