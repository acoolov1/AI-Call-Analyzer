import { User } from '../models/User.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { UserPortalInvitation } from '../models/UserPortalInvitation.js';
import { BadRequestError } from '../../utils/errors.ts';
import { UserLifecycleService } from './user-lifecycle.service.js';
import { buildPlaceholderEmail, isPlaceholderEmail, normalizeEmail } from './account-provisioning.service.js';

const ACCOUNT_MEMBER_ROLES = new Set(['account_owner', 'account_admin', 'user']);

function normalizeTimezone(value, fallback) {
  const timezone = String(value || '').trim() || fallback;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
  } catch {
    throw new BadRequestError('Invalid timezone format. Please use a valid IANA timezone.');
  }
  return timezone;
}

/** Placeholder emails (members without portal access) are shown as blank. */
export function withUiEmail(user) {
  return { ...user, email: isPlaceholderEmail(user.email) ? '' : normalizeEmail(user.email) };
}

/**
 * Managing people inside one account, shared by the console (admin) and the account's own
 * settings pages. `primaryOnly` limits a call to users whose default account is this one
 * (the PBX Users module); otherwise any member of the account qualifies.
 */
export class AccountMembersService {
  static async requireMember(accountId, userId, { primaryOnly = false } = {}) {
    const membership = await UserAccountMembership.findByUserAndAccount(userId, accountId);
    if (!membership || (primaryOnly && !membership.isDefault)) {
      throw new BadRequestError(primaryOnly
        ? 'User is not a primary member of this account'
        : 'User is not a member of this account');
    }
    const user = await User.findById(userId);
    return { user, membership };
  }

  static async updateMember({ accountId, userId, patch = {}, primaryOnly = false }) {
    const { user: current, membership } = await this.requireMember(accountId, userId, { primaryOnly });

    if (patch.role !== undefined && !ACCOUNT_MEMBER_ROLES.has(patch.role)) {
      throw new BadRequestError('Invalid account member role');
    }
    if (patch.role !== undefined || patch.siteId !== undefined) {
      await UserAccountMembership.upsert({
        userId,
        accountId,
        siteId: patch.siteId !== undefined ? patch.siteId : membership.siteId,
        role: patch.role !== undefined ? patch.role : membership.role,
        isDefault: membership.isDefault,
      });
    }

    const updates = {};
    if (patch.firstName !== undefined) updates.firstName = patch.firstName;
    if (patch.lastName !== undefined) updates.lastName = patch.lastName;
    if (patch.timezone !== undefined) updates.timezone = normalizeTimezone(patch.timezone, current.timezone || 'UTC');
    if (patch.status !== undefined) updates.status = patch.status;
    if (patch.canUseApp !== undefined) updates.canUseApp = patch.canUseApp;

    if (patch.email !== undefined) {
      const email = normalizeEmail(patch.email);
      updates.email = email || buildPlaceholderEmail(userId);
    }

    const portalAccess = patch.canUseApp !== undefined ? patch.canUseApp : current.canUseApp;
    if (portalAccess === true && isPlaceholderEmail(updates.email || current.email)) {
      throw new BadRequestError('Email is required before enabling App access');
    }

    const user = Object.keys(updates).length > 0
      ? await User.update(userId, updates)
      : await User.findById(userId);

    if (patch.canUseApp === false) {
      await UserPortalInvitation.deleteByUserId(userId);
    }
    return withUiEmail(user);
  }

  /**
   * Take someone out of an account: users who also belong elsewhere lose only this
   * membership; users who belong nowhere else are deleted. The owner is protected.
   */
  static async removeMember({ accountId, userId, removedByUserId = null, primaryOnly = false }) {
    const { membership } = await this.requireMember(accountId, userId, { primaryOnly });
    if (membership.role === 'account_owner') {
      throw new BadRequestError('Transfer ownership before removing the current owner');
    }

    const memberships = await UserAccountMembership.listByUserId(userId);
    if (memberships.length > 1) {
      await UserAccountMembership.remove(userId, accountId);
      return { userId, removed: 'membership' };
    }

    await UserLifecycleService.deleteUser(userId, { deletedByUserId: removedByUserId });
    return { userId, removed: 'user' };
  }
}
