import { getPool } from '../../config/database.js';
import { User } from '../models/User.js';
import { BadRequestError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';

export class UserLifecycleService {
  static async deleteUser(userId, { deletedByUserId = null } = {}) {
    const user = await User.findById(userId);

    if (user.role === 'super_admin') {
      throw new BadRequestError('You cannot delete a Super Admin account');
    }

    const deletedCounts = await countUserDeletes(userId);

    const authWarnings = [];

    // Self-hosted auth: the users row is the single source of truth. Deleting it cascades/nulls
    // all dependent rows (memberships, extensions, invitations, etc.) via FK constraints.
    const deleteResult = await deleteDatabaseUser(userId);
    deletedCounts.users = deleteResult.rowCount || 0;

    if (deletedCounts.users === 0) {
      authWarnings.push({
        userId,
        email: user.email,
        message: 'The application user row was already missing.',
      });
    }

    logger.info(
      {
        userId,
        email: user.email,
        deletedByUserId,
        deletedCounts,
        authWarningCount: authWarnings.length,
      },
      'User deleted'
    );

    return {
      userId,
      email: user.email,
      deletedCounts,
      authWarnings,
    };
  }
}

async function countUserDeletes(userId) {
  const pool = getPool();
  const counts = {
    interactions: 0,
    memberships: 0,
    extensionAssignments: 0,
    portalInvitations: 0,
    permissionOverrides: 0,
    users: 0,
  };

  const countQueries = [
    ['interactions', 'SELECT COUNT(*)::int AS count FROM interactions WHERE user_id = $1'],
    ['memberships', 'SELECT COUNT(*)::int AS count FROM user_account_memberships WHERE user_id = $1'],
    ['extensionAssignments', 'SELECT COUNT(*)::int AS count FROM user_extensions WHERE user_id = $1'],
    ['portalInvitations', 'SELECT COUNT(*)::int AS count FROM user_portal_invitations WHERE user_id = $1'],
    ['permissionOverrides', 'SELECT COUNT(*)::int AS count FROM user_permission_overrides WHERE user_id = $1'],
  ];

  for (const [key, sql] of countQueries) {
    const result = await pool.query(sql, [userId]);
    counts[key] = Number(result.rows[0]?.count || 0);
  }

  return counts;
}

async function deleteDatabaseUser(userId) {
  const pool = getPool();
  return pool.query('DELETE FROM users WHERE id = $1', [userId]);
}
