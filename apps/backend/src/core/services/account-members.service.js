import { query } from '../../config/database.ts';
import { User } from '../models/User.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { UserPortalInvitation } from '../models/UserPortalInvitation.js';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { UserLifecycleService } from './user-lifecycle.service.js';
import { assertMayActForOwner, buildPlaceholderEmail, isPlaceholderEmail, normalizeEmail } from './account-provisioning.service.js';
import { applyAccountConfig } from '../../pbx/asterisk/apply.service.js';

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

/** The name, email and timezone changes in `patch`, leaving out values that are already set. */
async function identityChanges(patch, current, userId) {
  const changes = {};
  if (patch.firstName !== undefined) changes.firstName = String(patch.firstName || '').trim();
  if (patch.lastName !== undefined) changes.lastName = String(patch.lastName || '').trim();
  if (patch.timezone !== undefined) changes.timezone = normalizeTimezone(patch.timezone, current.timezone);
  if (patch.email !== undefined) {
    const email = normalizeEmail(patch.email);
    // No email means a placeholder; keep the one they have rather than minting a new one.
    changes.email = email || (isPlaceholderEmail(current.email) ? current.email : buildPlaceholderEmail(userId));
  }

  for (const field of Object.keys(changes)) {
    const before = field === 'email' ? normalizeEmail(current.email) : current[field];
    if (changes[field] === before) delete changes[field];
  }
  if (changes.email && !isPlaceholderEmail(changes.email)) {
    await assertEmailAvailable(changes.email, userId);
  }
  return changes;
}

/**
 * Name, email and timezone belong to the person. An account changes them only for people who
 * belong to it alone; someone who is also in other accounts keeps them under their own control.
 */
function assertMayEditIdentity(actor, member) {
  if (!member.belongsToOtherAccounts || actor.isPlatformStaff || actor.userId === member.id) return;
  throw new ForbiddenError(
    'This person also belongs to another account, so their name, email and timezone can\'t be changed here.'
  );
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

    const identity = await identityChanges(patch, current, userId);
    if (Object.keys(identity).length > 0) {
      assertMayEditIdentity(actor, current);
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
    // The member's extensions are at their site, which decides their outbound caller ID.
    const siteChanged = access.siteId !== undefined && (access.siteId || null) !== membership.siteId;
    const warning = siteChanged ? await applyAccountConfig(accountId) : null;
    return { member: await this.getMember(accountId, userId), warning };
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
