import { validationResult } from 'express-validator';
import { User } from '../models/User.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.ts';
import { logger } from '../../utils/logger.ts';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { Site } from '../models/Site.js';
import { UserLifecycleService } from '../services/user-lifecycle.service.js';
import { applyAccountConfig } from '../../pbx/asterisk/apply.service.js';

function ensureValid(req) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    throw new BadRequestError(result.array().map((entry) => entry.msg).join(', '));
  }
}

/** A customer user; platform staff are managed from AdminStaffController. */
async function findCustomer(userId) {
  const user = await User.findById(userId);
  if (user.platformRole) {
    throw new NotFoundError('User');
  }
  return user;
}

/** Console Users page: customer users across accounts (customer_users.*). */
export class AdminUsersController {
  static async listUsers(req, res, next) {
    try {
      res.json({ success: true, data: await User.listCustomers() });
    } catch (error) {
      next(error);
    }
  }

  static async getUser(req, res, next) {
    try {
      res.json({ success: true, data: await findCustomer(req.params.userId) });
    } catch (error) {
      next(error);
    }
  }

  /** Activate or deactivate a person in every account. Takes effect on their next request. */
  static async updateUserStatus(req, res, next) {
    try {
      ensureValid(req);
      const { userId } = req.params;
      await findCustomer(userId);
      await User.update(userId, { status: req.body.status });
      logger.info({ adminId: req.user.id, userId, status: req.body.status }, 'User status changed');
      res.json({
        success: true,
        data: await User.findById(userId),
        message: req.body.status === 'active' ? 'User activated' : 'User deactivated',
      });
    } catch (error) {
      next(error);
    }
  }

  static async deleteUser(req, res, next) {
    try {
      const { userId } = req.params;
      await findCustomer(userId);
      const result = await UserLifecycleService.deleteUser(userId, { deletedByUserId: req.user.id });
      res.json({ success: true, data: result, message: `User ${result.email} has been deleted` });
    } catch (error) {
      next(error);
    }
  }

  static async listUserMemberships(req, res, next) {
    try {
      res.json({ success: true, data: await UserAccountMembership.listByUserId(req.params.userId) });
    } catch (error) {
      next(error);
    }
  }

  static async upsertUserMembership(req, res, next) {
    try {
      ensureValid(req);
      const { accountId, siteId, role, isDefault } = req.body;
      const before = await UserAccountMembership.findByUserAndAccount(req.params.userId, accountId);
      const membership = await UserAccountMembership.upsert({
        userId: req.params.userId,
        accountId,
        siteId: siteId || null,
        role,
        isDefault: isDefault === true,
      });
      // The user's extensions are at their site, which decides their outbound caller ID.
      const warning = before && before.siteId !== membership.siteId ? await applyAccountConfig(accountId) : null;
      res.json({ success: true, data: membership, message: 'User account access updated', ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  static async removeUserMembership(req, res, next) {
    try {
      ensureValid(req);
      const { userId, accountId } = req.params;
      const nextMembership = await UserAccountMembership.remove(userId, accountId);
      res.json({ success: true, data: nextMembership, message: 'User account access removed' });
    } catch (error) {
      next(error);
    }
  }

  static async listAccountSites(req, res, next) {
    try {
      ensureValid(req);
      res.json({ success: true, data: await Site.listByAccountId(req.params.accountId) });
    } catch (error) {
      next(error);
    }
  }
}
