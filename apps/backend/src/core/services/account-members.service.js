import { query } from '../../config/database.ts';
import { User } from '../models/User.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { UserPortalInvitation } from '../models/UserPortalInvitation.js';
import { BadRequestError } from '../../utils/errors.ts';
import { UserLifecycleService } from './user-lifecycle.service.js';
import { assertMayActForOwner, buildPlaceholderEmail, isPlaceholderEmail, normalizeEmail } from './account-provisioning.service.js';

const ACCESS_FIELDS = ['role', 'status', 'canUseApp'];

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
export function withUiEmail(member) {
  return { ...member, email: isPlaceholderEmail(member.email) ? '' : normalizeEmail(member.email) };
}

async function assertEmailAvailable(email, userId) {
  const result = await query('SELECT 1 FROM users WHERE lower(email) = lower($1) AND id <> $2 LIMIT 1', [email, userId]);
  if (result.rows.length > 0) {
    throw new BadRequestError('A user with this email already exists');
  }
}

/**
 * Managing the people in one account: used by the account's own Users pages and by platform
 * staff working inside the account. Role, site, status and app access belong to the
 * membership in this account; name, email and timezone belong to the person.
 */
export class AccountMembersService {
  static async listMembers(accountId) {
    return (await User.listByAccountId(accountId)).map(withUiEmail);
  }

  static async getMember(accountId, userId) {
    return withUiEmail(await User.findMember(accountId, userId));
  }

  static async updateMember({ accountId, userId, patch = {}, actor }) {
    const membership = await UserAccountMembership.requireByUserAndAccount(userId, accountId);
    if (membership.role === 'account_owner') {
      assertMayActForOwner(actor, userId, 'Only the account owner can change the owner\'s details');
    }
    const current = await User.findMember(accountId, userId);

    const changesOwnAccess = userId === actor.userId
      && ACCESS_FIELDS.some((field) => patch[field] !== undefined && patch[field] !== membership[field]);
    if (changesOwnAccess) {
      throw new BadRequestError('You cannot change your own role, status or app access');
    }

    const identity = {};
    if (patch.firstName !== undefined) identity.firstName = String(patch.firstName || '').trim();
    if (patch.lastName !== undefined) identity.lastName = String(patch.lastName || '').trim();
    if (patch.timezone !== undefined) identity.timezone = normalizeTimezone(patch.timezone, current.timezone);
    if (patch.email !== undefined) {
      const email = normalizeEmail(patch.email);
      if (email) await assertEmailAvailable(email, userId);
      identity.email = email || buildPlaceholderEmail(userId);
    }

    const canUseApp = patch.canUseApp ?? membership.canUseApp;
    if (canUseApp && isPlaceholderEmail(identity.email ?? current.email)) {
      throw new BadRequestError('Email is required before enabling App access');
    }

    const access = {};
    for (const field of [...ACCESS_FIELDS, 'siteId']) {
      if (patch[field] !== undefined) access[field] = patch[field];
    }
    if (Object.keys(access).length > 0) {
      await UserAccountMembership.update(userId, accountId, access);
    }
    if (Object.keys(identity).length > 0) {
      await User.update(userId, identity);
    }
    if (patch.canUseApp === false) {
      await UserPortalInvitation.withdrawPending(userId, accountId);
    }
    return this.getMember(accountId, userId);
  }

  /**
   * Take someone out of an account: people who also belong elsewhere lose only this
   * membership; people who belong nowhere else are deleted. The owner is protected.
   */
  static async removeMember({ accountId, userId, removedByUserId = null }) {
    const membership = await UserAccountMembership.requireByUserAndAccount(userId, accountId);
    if (membership.role === 'account_owner') {
      throw new BadRequestError('Transfer ownership before removing the current owner');
    }
    if (userId === removedByUserId) {
      throw new BadRequestError('You cannot remove yourself from the account');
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
