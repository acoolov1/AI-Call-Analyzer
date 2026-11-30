import { query } from '../../config/database.js';
import { User } from '../models/User.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { AccountProvisioningService } from '../services/account-provisioning.service.js';
import { BadRequestError } from '../../utils/errors.js';
import { buildPlaceholderEmail, isPlaceholderEmail, normalizeEmail } from '../services/account-provisioning.service.js';
import { resolveTargetAccountId } from '../../utils/account-scope.js';
import { requirePermission } from '../../utils/require-permission.js';

const ACCOUNT_MEMBER_ROLES = new Set(['account_owner', 'account_admin', 'user']);

function safeUiEmail(value) {
  const normalized = normalizeEmail(value);
  return isPlaceholderEmail(normalized) ? '' : normalized;
}

function normalizeTimezoneInput(value, fallback = 'UTC') {
  const timezone = String(value || '').trim() || fallback;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
  } catch {
    throw new BadRequestError('Invalid timezone format. Please use a valid IANA timezone.');
  }
  return timezone;
}

async function requireAccountMember(accountId, userId) {
  const membership = await UserAccountMembership.findByUserAndAccount(userId, accountId);
  const user = await User.findById(userId);
  if (!membership || !ACCOUNT_MEMBER_ROLES.has(membership.role)) {
    throw new BadRequestError('User is not a member of this account');
  }
  return {
    ...user,
    membershipRole: membership.role,
    membershipSiteId: membership.siteId,
    membershipIsDefault: membership.isDefault,
  };
}

export class AccountMembersController {
  static async listMembers(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.view');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const members = await User.listAccessibleByAccountId(accountId);
      res.json({
        success: true,
        data: members,
      });
    } catch (error) {
      next(error);
    }
  }

  static async createMember(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const { userId } = await AccountProvisioningService.createMember({
        ...(req.body || {}),
        accountId,
        createdByUserId: req.user?.id || null,
      });
      const member = await User.findById(userId);
      res.status(201).json({
        success: true,
        data: member,
        message: 'Member created successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateMember(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const userId = req.params.userId;
      const current = await requireAccountMember(accountId, userId);
      const patch = { ...(req.body || {}) };
      const normalizedEmail = patch.email !== undefined ? normalizeEmail(patch.email) : undefined;
      const hadOwner = (await User.listAccessibleByAccountId(accountId)).some((member) => (
        member.role === 'account_owner' && member.id !== userId
      ));

      if (patch.role !== undefined) {
        if (!ACCOUNT_MEMBER_ROLES.has(patch.role)) {
          throw new BadRequestError('Invalid account member role');
        }
        if (current.membershipRole === 'account_owner' && patch.role !== 'account_owner') {
          throw new BadRequestError('Use transfer ownership to change the current owner');
        }
        if (current.membershipRole !== 'account_owner' && patch.role === 'account_owner' && hadOwner) {
          throw new BadRequestError('Use transfer ownership to promote a member to owner');
        }
      }

      if (patch.siteId !== undefined && patch.siteId !== null) {
        const siteCheck = await query(
          `SELECT id
           FROM sites
           WHERE id = $1
             AND account_id = $2
           LIMIT 1`,
          [patch.siteId, accountId]
        );
        if (siteCheck.rows.length === 0) {
          throw new BadRequestError('Selected site does not belong to this account');
        }
      }

      if (patch.role !== undefined || patch.siteId !== undefined) {
        const membership = await UserAccountMembership.findByUserAndAccount(userId, accountId);
        await UserAccountMembership.upsert({
          userId,
          accountId,
          siteId: patch.siteId !== undefined ? patch.siteId : membership?.siteId || null,
          role: patch.role !== undefined ? patch.role : membership?.role || 'user',
          isDefault: membership?.isDefault === true,
        });
      }

      const userUpdates = {};
      if (patch.firstName !== undefined) userUpdates.firstName = patch.firstName;
      if (patch.lastName !== undefined) userUpdates.lastName = patch.lastName;
      if (patch.timezone !== undefined) userUpdates.timezone = normalizeTimezoneInput(patch.timezone, current.timezone || 'UTC');
      if (patch.canUseApp !== undefined) userUpdates.canUseApp = patch.canUseApp;

      if (patch.email !== undefined) {
        if (!normalizedEmail && patch.canUseApp !== true) {
          userUpdates.email = buildPlaceholderEmail(userId);
        } else if (normalizedEmail) {
          userUpdates.email = normalizedEmail;
        }
      }

      if (patch.canUseApp === true) {
        const nextEmail = normalizeEmail(userUpdates.email || current.email);
        if (!nextEmail || isPlaceholderEmail(nextEmail)) {
          throw new BadRequestError('Email is required before enabling App access');
        }
      } else if (patch.canUseApp === false && patch.email !== undefined && !normalizedEmail) {
        userUpdates.email = buildPlaceholderEmail(userId);
      }

      // Email now lives only in public.users and is persisted by User.update below
      // (no separate auth store to keep in sync since self-hosted auth).

      const member = Object.keys(userUpdates).length > 0
        ? await User.update(userId, userUpdates)
        : await User.findById(userId);

      if (patch.canUseApp === false) {
        const { UserPortalInvitation } = await import('../models/UserPortalInvitation.js');
        await UserPortalInvitation.deleteByUserId(userId);
      } else if (patch.canUseApp === true) {
        const nextEmail = normalizeEmail(userUpdates.email || member.email);
        if (!nextEmail || isPlaceholderEmail(nextEmail)) {
          throw new BadRequestError('Email is required before enabling App access');
        }
      }

      const responseMember = {
        ...member,
        email: safeUiEmail(member.email),
      };
      res.json({
        success: true,
        data: responseMember,
        message: 'Member updated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async deleteMember(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.delete');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const userId = req.params.userId;
      const member = await requireAccountMember(accountId, userId);

      if (member.membershipRole === 'account_owner') {
        throw new BadRequestError('Transfer ownership before deleting the current owner');
      }

      const memberships = await UserAccountMembership.listByUserId(userId);
      const callDeleteResult = await query(
        'DELETE FROM interactions WHERE user_id = $1 AND account_id = $2',
        [userId, accountId]
      );
      const deletedCallCount = callDeleteResult.rowCount || 0;

      if (memberships.length > 1) {
        await UserAccountMembership.remove(userId, accountId);
      } else {
        // Last membership: remove the user entirely. FK constraints cascade/null the rest.
        await query('DELETE FROM users WHERE id = $1', [userId]);
      }

      res.json({
        success: true,
        message: `Member deleted successfully (${deletedCallCount} calls removed)`,
      });
    } catch (error) {
      next(error);
    }
  }

  static async transferOwnership(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const { newOwnerUserId } = req.body || {};
      if (!newOwnerUserId) {
        throw new BadRequestError('newOwnerUserId is required');
      }

      const transfer = await AccountProvisioningService.transferOwnership({
        accountId,
        newOwnerUserId,
      });

      const owner = await User.findById(transfer.newOwnerId);
      res.json({
        success: true,
        data: owner,
        message: 'Ownership transferred successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async sendPortalInvite(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const result = await AccountProvisioningService.sendMemberPortalInvite({
        accountId,
        userId: req.params.userId,
        createdByUserId: req.user?.id || null,
      });
      const member = await User.findById(result.userId);
      res.json({
        success: true,
        data: member,
        message: 'Portal invite sent successfully',
      });
    } catch (error) {
      next(error);
    }
  }
}
