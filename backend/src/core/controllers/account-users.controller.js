import { query } from '../../config/database.js';
import { User } from '../models/User.js';
import { Site } from '../models/Site.js';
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
  if (!membership || !ACCOUNT_MEMBER_ROLES.has(membership.role) || membership.isDefault !== true) {
    throw new BadRequestError('User is not a primary member of this account');
  }
  return {
    ...user,
    membershipRole: membership.role,
    membershipSiteId: membership.siteId,
    membershipIsDefault: membership.isDefault,
  };
}

export class AccountUsersController {
  static async listUsers(req, res, next) {
    try {
      await requirePermission(req, 'users.view');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const users = await User.listByAccountId(accountId);
      res.json({
        success: true,
        data: users,
      });
    } catch (error) {
      next(error);
    }
  }

  static async listSites(req, res, next) {
    try {
      await requirePermission(req, 'users.view');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const sites = await Site.listByAccountId(accountId);
      res.json({
        success: true,
        data: sites,
      });
    } catch (error) {
      next(error);
    }
  }

  static async createUser(req, res, next) {
    try {
      await requirePermission(req, 'users.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const { userId } = await AccountProvisioningService.createMember({
        ...(req.body || {}),
        accountId,
        createdByUserId: req.user?.id || null,
      });
      const user = await User.findById(userId);
      res.status(201).json({
        success: true,
        data: user,
        message: 'User created successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateUser(req, res, next) {
    try {
      await requirePermission(req, 'users.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const userId = req.params.userId;
      const current = await requireAccountMember(accountId, userId);
      const patch = { ...(req.body || {}) };
      const normalizedEmail = patch.email !== undefined ? normalizeEmail(patch.email) : undefined;
      const hadOwner = (await User.listByAccountId(accountId)).some((user) => (
        user.role === 'account_owner' && user.id !== userId
      ));

      if (patch.role !== undefined) {
        if (!ACCOUNT_MEMBER_ROLES.has(patch.role)) {
          throw new BadRequestError('Invalid account user role');
        }
        if (current.membershipRole === 'account_owner' && patch.role !== 'account_owner') {
          throw new BadRequestError('Use transfer ownership to change the current owner');
        }
        if (current.membershipRole !== 'account_owner' && patch.role === 'account_owner' && hadOwner) {
          throw new BadRequestError('Use transfer ownership to promote a user to owner');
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
          isDefault: true,
        });
      }

      const userUpdates = {};
      if (patch.firstName !== undefined) userUpdates.firstName = patch.firstName;
      if (patch.lastName !== undefined) userUpdates.lastName = patch.lastName;
      if (patch.timezone !== undefined) userUpdates.timezone = normalizeTimezoneInput(patch.timezone, current.timezone || 'UTC');
      if (patch.canUseApp !== undefined) userUpdates.canUseApp = patch.canUseApp;
      if (patch.status !== undefined) userUpdates.status = patch.status;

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

      const user = Object.keys(userUpdates).length > 0
        ? await User.update(userId, userUpdates)
        : await User.findById(userId);

      if (patch.canUseApp === false) {
        const { UserPortalInvitation } = await import('../models/UserPortalInvitation.js');
        await UserPortalInvitation.deleteByUserId(userId);
      } else if (patch.canUseApp === true) {
        const nextEmail = normalizeEmail(userUpdates.email || user.email);
        if (!nextEmail || isPlaceholderEmail(nextEmail)) {
          throw new BadRequestError('Email is required before enabling App access');
        }
      }

      res.json({
        success: true,
        data: {
          ...user,
          email: safeUiEmail(user.email),
        },
        message: 'User updated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async deleteUser(req, res, next) {
    try {
      await requirePermission(req, 'users.delete');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const userId = req.params.userId;
      const user = await requireAccountMember(accountId, userId);

      if (user.membershipRole === 'account_owner') {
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
        message: `User deleted successfully (${deletedCallCount} calls removed)`,
      });
    } catch (error) {
      next(error);
    }
  }
}
