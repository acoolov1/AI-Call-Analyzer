import { getPool, query } from '../../config/database.ts';
import { BadRequestError, NotFoundError } from '../../utils/errors.ts';
import { isPlatformRole } from '../../utils/roles.ts';
import { unassignUserExtensions } from '../services/extension-assignments.js';

const TENANT_ROLE_VALUES = ['account_owner', 'account_admin', 'user'];

function mapMembershipRow(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    accountId: row.account_id,
    siteId: row.site_id || null,
    role: row.role || 'user',
    isDefault: row.is_default === true,
    accountName: row.account_name || '',
    accountStatus: row.account_status || 'active',
    siteName: row.site_name || '',
    siteTimezone: row.site_timezone || 'UTC',
    createdAt: row.created_at ? row.created_at.toISOString() : null,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
  };
}

function assertTenantRole(role) {
  if (!TENANT_ROLE_VALUES.includes(role)) {
    throw new BadRequestError(`Invalid tenant role. Must be one of: ${TENANT_ROLE_VALUES.join(', ')}`);
  }
}

async function setDefaultFlags(userId, accountId) {
  await query(
    `UPDATE user_account_memberships
     SET is_default = CASE WHEN account_id = $2 THEN true ELSE false END,
         updated_at = NOW()
     WHERE user_id = $1`,
    [userId, accountId]
  );
}

async function getPrimarySiteId(accountId) {
  const result = await query(
    `SELECT id
     FROM sites
     WHERE account_id = $1
     ORDER BY is_primary DESC, created_at ASC
     LIMIT 1`,
    [accountId]
  );
  return result.rows[0]?.id || null;
}

async function getUserRow(userId) {
  const result = await query('SELECT id, account_id, role FROM users WHERE id = $1 LIMIT 1', [userId]);
  if (result.rows.length === 0) {
    throw new NotFoundError('User');
  }
  return result.rows[0];
}

/** Point users.account_id/site_id/role at the membership the user is working in. */
async function setActiveMembership(userId, membership) {
  const siteId = membership.siteId || await getPrimarySiteId(membership.accountId);
  await query(
    `UPDATE users
     SET account_id = $2,
         site_id = $3,
         role = $4,
         updated_at = NOW()
     WHERE id = $1`,
    [userId, membership.accountId, siteId, membership.role]
  );
}

/** Keep the active account if the user still belongs to it, otherwise fall back to the default. */
async function syncActiveMembership(userId, preferredAccountId) {
  const memberships = await UserAccountMembership.listByUserId(userId);
  const next =
    memberships.find((membership) => membership.accountId === preferredAccountId)
    || memberships.find((membership) => membership.isDefault)
    || memberships[0];
  if (next) {
    await setActiveMembership(userId, next);
  }
  return next || null;
}

export class UserAccountMembership {
  static async listByUserId(userId) {
    const result = await query(
      `SELECT
         m.user_id,
         m.account_id,
         m.site_id,
         m.role,
         m.is_default,
         m.created_at,
         m.updated_at,
         a.name AS account_name,
         a.status AS account_status,
         s.name AS site_name,
         s.timezone AS site_timezone
       FROM user_account_memberships m
       JOIN accounts a ON a.id = m.account_id
       LEFT JOIN sites s ON s.id = m.site_id
       WHERE m.user_id = $1
       ORDER BY m.is_default DESC, a.name ASC, m.created_at ASC`,
      [userId]
    );
    return result.rows.map(mapMembershipRow);
  }

  static async findByUserAndAccount(userId, accountId) {
    const memberships = await this.listByUserId(userId);
    return memberships.find((membership) => membership.accountId === accountId) || null;
  }

  /**
   * Add or update a user's membership in an account. Owners change only through transfer
   * ownership, so this never creates a second owner or demotes the current one.
   */
  static async upsert({ userId, accountId, siteId = null, role, isDefault = false }) {
    assertTenantRole(role);

    const user = await getUserRow(userId);
    if (isPlatformRole(user.role)) {
      throw new BadRequestError('Platform staff cannot be added to customer accounts');
    }

    const existing = await this.findByUserAndAccount(userId, accountId);
    if (existing?.role === 'account_owner' && role !== 'account_owner') {
      throw new BadRequestError('Use transfer ownership to change the current owner');
    }
    if (existing?.role !== 'account_owner' && role === 'account_owner') {
      const owner = await query(
        `SELECT 1 FROM user_account_memberships WHERE account_id = $1 AND role = 'account_owner' LIMIT 1`,
        [accountId]
      );
      if (owner.rows.length > 0) {
        throw new BadRequestError('This account already has an owner. Use transfer ownership instead.');
      }
    }

    if (siteId) {
      const siteCheck = await query(
        'SELECT 1 FROM sites WHERE id = $1 AND account_id = $2 LIMIT 1',
        [siteId, accountId]
      );
      if (siteCheck.rows.length === 0) {
        throw new BadRequestError('Selected site does not belong to this account');
      }
    }

    await query(
      `INSERT INTO user_account_memberships (
         user_id,
         account_id,
         site_id,
         role,
         is_default,
         created_at,
         updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, NOW(), NOW()
       )
       ON CONFLICT (user_id, account_id) DO UPDATE SET
         site_id = EXCLUDED.site_id,
         role = EXCLUDED.role,
         is_default = EXCLUDED.is_default,
         updated_at = NOW()`,
      [userId, accountId, siteId, role, isDefault]
    );

    if (isDefault) {
      await setDefaultFlags(userId, accountId);
    }

    await syncActiveMembership(userId, user.account_id || accountId);
    return this.findByUserAndAccount(userId, accountId);
  }

  /**
   * Remove a user from one account they share with others. Their extensions in that account
   * are unassigned and their overrides there go with the membership; their default and
   * active account move to a remaining membership.
   */
  static async remove(userId, accountId) {
    const memberships = await this.listByUserId(userId);
    const target = memberships.find((membership) => membership.accountId === accountId);
    if (!target) {
      throw new NotFoundError('User account membership');
    }
    if (target.role === 'account_owner') {
      throw new BadRequestError('Transfer ownership before removing the current owner');
    }
    const remaining = memberships.filter((membership) => membership.accountId !== accountId);
    if (remaining.length === 0) {
      throw new BadRequestError('A user must keep at least one account membership');
    }

    const user = await getUserRow(userId);
    await query('DELETE FROM user_account_memberships WHERE user_id = $1 AND account_id = $2', [userId, accountId]);
    await unassignUserExtensions(getPool(), userId, { accountId });

    if (target.isDefault) {
      await setDefaultFlags(userId, remaining[0].accountId);
    }
    return syncActiveMembership(userId, user.account_id === accountId ? null : user.account_id);
  }

  static async switchActiveAccount(userId, accountId, { persistDefault = true } = {}) {
    const membership = await this.findByUserAndAccount(userId, accountId);
    if (!membership) {
      throw new BadRequestError('You do not have access to that account');
    }
    await setActiveMembership(userId, membership);
    if (persistDefault) {
      await setDefaultFlags(userId, accountId);
    }
    return this.findByUserAndAccount(userId, accountId);
  }
}
