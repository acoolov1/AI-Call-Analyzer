import { ACCOUNT_ROLES, isAccountRole } from '@wisecall/types/catalog';
import { getPool, query } from '../../config/database.ts';
import { BadRequestError, NotFoundError } from '../../utils/errors.ts';
import { unassignUserExtensions } from '../services/extension-assignments.js';

const MEMBER_STATUS_VALUES = ['active', 'inactive'];

function mapMembershipRow(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    accountId: row.account_id,
    accountName: row.account_name || '',
    accountStatus: row.account_status || 'active',
    siteId: row.site_id || null,
    siteName: row.site_name || '',
    siteTimezone: row.site_timezone || 'UTC',
    role: row.role,
    status: row.status,
    canUseApp: row.can_use_app === true,
    isDefault: row.is_default === true,
    createdAt: row.created_at ? row.created_at.toISOString() : null,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
  };
}

function assertAccountRole(role) {
  if (!isAccountRole(role)) {
    throw new BadRequestError(`Invalid account role. Must be one of: ${ACCOUNT_ROLES.join(', ')}`);
  }
}

async function setDefaultFlags(userId, accountId) {
  await query(
    `UPDATE user_account_memberships
     SET is_default = (account_id = $2),
         updated_at = NOW()
     WHERE user_id = $1`,
    [userId, accountId]
  );
}

async function assertSiteInAccount(siteId, accountId) {
  if (!siteId) return;
  const result = await query('SELECT 1 FROM sites WHERE id = $1 AND account_id = $2 LIMIT 1', [siteId, accountId]);
  if (result.rows.length === 0) {
    throw new BadRequestError('Selected site does not belong to this account');
  }
}

async function assertNoOtherOwner(accountId, userId) {
  const result = await query(
    `SELECT 1 FROM user_account_memberships
     WHERE account_id = $1 AND role = 'account_owner' AND user_id <> $2
     LIMIT 1`,
    [accountId, userId]
  );
  if (result.rows.length > 0) {
    throw new BadRequestError('This account already has an owner. Use transfer ownership instead.');
  }
}

export class UserAccountMembership {
  /** Why the person can't work in this account right now, or null when they can. */
  static blockReason(membership) {
    if (!membership) return 'You do not have access to that account';
    if (membership.accountStatus !== 'active') {
      return 'This account has been deactivated. Contact support to restore access.';
    }
    if (membership.status !== 'active') return 'Your access to this account has been deactivated';
    if (!membership.canUseApp) return 'App access is disabled for this account';
    return null;
  }

  static isUsable(membership) {
    return this.blockReason(membership) === null;
  }

  /**
   * The membership a request acts in: the requested account if given (null when the person
   * isn't a member), otherwise the default account if usable, otherwise the first usable one,
   * otherwise the default (so callers can say why it isn't usable).
   */
  static pickActive(memberships, requestedAccountId = null) {
    if (requestedAccountId) {
      return memberships.find((membership) => membership.accountId === requestedAccountId) || null;
    }
    const defaultMembership = memberships.find((membership) => membership.isDefault) || memberships[0] || null;
    if (this.isUsable(defaultMembership)) return defaultMembership;
    return memberships.find((membership) => this.isUsable(membership)) || defaultMembership;
  }

  static async listByUserId(userId) {
    const result = await query(
      `SELECT
         m.user_id,
         m.account_id,
         m.site_id,
         m.role,
         m.status,
         m.can_use_app,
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

  static async requireByUserAndAccount(userId, accountId) {
    const membership = await this.findByUserAndAccount(userId, accountId);
    if (!membership) {
      throw new BadRequestError('User is not a member of this account');
    }
    return membership;
  }

  /**
   * Console: add a person to an account, or change their role/site/default there. Owners
   * change only through transfer ownership.
   */
  static async upsert({ userId, accountId, siteId = null, role, isDefault = false }) {
    assertAccountRole(role);

    const user = await query('SELECT platform_role FROM users WHERE id = $1', [userId]);
    if (user.rows.length === 0) throw new NotFoundError('User');
    if (user.rows[0].platform_role) {
      throw new BadRequestError('Platform staff cannot be added to customer accounts');
    }

    const existing = await this.findByUserAndAccount(userId, accountId);
    if (existing?.role === 'account_owner' && role !== 'account_owner') {
      throw new BadRequestError('Use transfer ownership to change the current owner');
    }
    if (role === 'account_owner') {
      await assertNoOtherOwner(accountId, userId);
    }
    await assertSiteInAccount(siteId, accountId);

    await query(
      `INSERT INTO user_account_memberships (user_id, account_id, site_id, role, is_default, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
       ON CONFLICT (user_id, account_id) DO UPDATE SET
         site_id = EXCLUDED.site_id,
         role = EXCLUDED.role,
         is_default = EXCLUDED.is_default,
         updated_at = NOW()`,
      [userId, accountId, siteId, role, isDefault]
    );

    const memberships = await this.listByUserId(userId);
    if (isDefault || !memberships.some((membership) => membership.isDefault)) {
      await setDefaultFlags(userId, accountId);
    }
    return this.findByUserAndAccount(userId, accountId);
  }

  /** Change a member's role, site, status or app access in one account. */
  static async update(userId, accountId, patch = {}) {
    const membership = await this.requireByUserAndAccount(userId, accountId);
    const next = {
      role: patch.role ?? membership.role,
      siteId: patch.siteId !== undefined ? patch.siteId : membership.siteId,
      status: patch.status ?? membership.status,
      canUseApp: patch.canUseApp ?? membership.canUseApp,
    };

    assertAccountRole(next.role);
    if (!MEMBER_STATUS_VALUES.includes(next.status)) {
      throw new BadRequestError('Status must be active or inactive');
    }
    if (typeof next.canUseApp !== 'boolean') {
      throw new BadRequestError('App access must be true or false');
    }
    if (membership.role === 'account_owner' && next.role !== 'account_owner') {
      throw new BadRequestError('Use transfer ownership to change the current owner');
    }
    if (membership.role !== 'account_owner' && next.role === 'account_owner') {
      throw new BadRequestError('Use transfer ownership to make someone the owner');
    }
    if (next.role === 'account_owner' && next.status !== 'active') {
      throw new BadRequestError('The account owner cannot be deactivated. Transfer ownership first.');
    }
    await assertSiteInAccount(next.siteId, accountId);

    await query(
      `UPDATE user_account_memberships
       SET role = $3, site_id = $4, status = $5, can_use_app = $6, updated_at = NOW()
       WHERE user_id = $1 AND account_id = $2`,
      [userId, accountId, next.role, next.siteId, next.status, next.canUseApp]
    );
    return this.findByUserAndAccount(userId, accountId);
  }

  /** The account a new session lands in. */
  static async setDefault(userId, accountId) {
    await this.requireByUserAndAccount(userId, accountId);
    await setDefaultFlags(userId, accountId);
    return this.findByUserAndAccount(userId, accountId);
  }

  /**
   * Remove a person from one account they share with others. Their extensions there are
   * unassigned, their overrides there go with the membership, and their default moves to a
   * remaining account.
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

    await query('DELETE FROM user_account_memberships WHERE user_id = $1 AND account_id = $2', [userId, accountId]);
    await unassignUserExtensions(getPool(), userId, { accountId });

    if (target.isDefault) {
      await setDefaultFlags(userId, remaining[0].accountId);
    }
    return this.findByUserAndAccount(userId, remaining[0].accountId);
  }
}
