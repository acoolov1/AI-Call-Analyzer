import { randomUUID } from 'node:crypto';
import { User } from '../models/User.js';
import { query } from '../../config/database.ts';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { logger } from '../../utils/logger.ts';
import { hashPassword } from '../services/auth.service.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { Site } from '../models/Site.js';
import { UserLifecycleService } from '../services/user-lifecycle.service.js';
import { isPlatformRole } from '../../utils/roles.ts';

/** Only a super admin may create, change or remove platform staff (super_admin/admin). */
function ensureCanManageRole(req, role) {
  if (isPlatformRole(role) && req.user?.role !== 'super_admin') {
    throw new ForbiddenError('Super Admin access required to manage platform admins');
  }
}

export class AdminUsersController {
  /**
   * GET /api/v1/admin/users
   * Every user, with the accounts they belong to.
   */
  static async listUsers(req, res, next) {
    try {
      const users = await User.findAll();
      res.json({
        success: true,
        data: users.map((user) => ({
          ...user,
          accounts: (user.accessibleAccounts || []).map((account) => ({
            accountId: account.accountId,
            accountName: account.accountName,
            role: account.role,
            isDefault: account.isDefault,
          })),
        })),
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/users/:userId
   */
  static async getUser(req, res, next) {
    try {
      const user = await User.findById(req.params.userId);
      res.json({
        success: true,
        data: { ...user, accountMemberships: user.accessibleAccounts || [] },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/admin/users/:userId
   */
  static async deleteUser(req, res, next) {
    try {
      const { userId } = req.params;
      if (userId === req.user.id) {
        throw new BadRequestError('You cannot delete your own account');
      }
      ensureCanManageRole(req, (await User.findById(userId)).role);

      const result = await UserLifecycleService.deleteUser(userId, { deletedByUserId: req.user.id });
      res.json({
        success: true,
        data: result,
        message: `User ${result.email} has been deleted`,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/users
   * Create platform staff. Customer users are created inside their account.
   *
   * Body: email, password, role ('admin' | 'super_admin'), canUseApp
   */
  static async createUser(req, res, next) {
    try {
      const { email, password, role, canUseApp } = req.body || {};

      if (!isPlatformRole(role)) {
        throw new BadRequestError('role must be admin or super_admin');
      }
      ensureCanManageRole(req, role);
      if (!email || typeof email !== 'string') {
        throw new BadRequestError('email is required');
      }
      if (!password || typeof password !== 'string' || password.length < 8) {
        throw new BadRequestError('password is required (min 8 chars)');
      }

      const normalizedEmail = email.trim().toLowerCase();
      if (await User.findAuthByEmail(normalizedEmail)) {
        throw new BadRequestError('A user with this email already exists');
      }

      // Admin-created staff are considered email-confirmed.
      const userId = randomUUID();
      await query(
        `INSERT INTO users (
          id,
          email,
          role,
          can_use_app,
          password_hash,
          email_confirmed_at,
          timezone,
          created_at,
          updated_at
        ) VALUES ($1, $2, $3, $4, $5, NOW(), 'UTC', NOW(), NOW())`,
        [userId, normalizedEmail, role, canUseApp === true, await hashPassword(password)]
      );

      logger.info({ adminId: req.user.id, userId, role }, 'Platform user created');
      res.status(201).json({
        success: true,
        data: await User.findById(userId),
        message: 'User created successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/users/:userId/access
   * Update capability flags.
   */
  static async updateUserAccess(req, res, next) {
    try {
      const { userId } = req.params;
      const { canUseApp } = req.body || {};

      if (userId === req.user.id) {
        throw new BadRequestError('You cannot change your own access flags');
      }

      const targetUser = await User.findById(userId);
      if (targetUser.role === 'super_admin') {
        throw new BadRequestError('You cannot change access flags for a Super Admin');
      }
      ensureCanManageRole(req, targetUser.role);

      const updates = {};
      if (typeof canUseApp === 'boolean') updates.canUseApp = canUseApp;

      if (Object.keys(updates).length === 0) {
        throw new BadRequestError('No valid fields to update');
      }

      const updated = await User.update(userId, updates);

      res.json({
        success: true,
        data: updated,
        message: 'User access updated',
      });
    } catch (error) {
      next(error);
    }
  }

  static async listUserMemberships(req, res, next) {
    try {
      const { userId } = req.params;
      const memberships = await UserAccountMembership.listByUserId(userId);
      res.json({
        success: true,
        data: memberships,
      });
    } catch (error) {
      next(error);
    }
  }

  static async upsertUserMembership(req, res, next) {
    try {
      const { userId } = req.params;
      const { accountId, siteId, role, isDefault } = req.body || {};

      if (!accountId || typeof accountId !== 'string') {
        throw new BadRequestError('accountId is required');
      }
      if (!role || typeof role !== 'string') {
        throw new BadRequestError('role is required');
      }

      const membership = await UserAccountMembership.upsert({
        userId,
        accountId,
        siteId: typeof siteId === 'string' && siteId.trim() ? siteId.trim() : null,
        role,
        isDefault: isDefault === true,
      });

      const user = await User.findById(userId);
      res.json({
        success: true,
        data: {
          user,
          membership,
        },
        message: 'User account access updated',
      });
    } catch (error) {
      next(error);
    }
  }

  static async removeUserMembership(req, res, next) {
    try {
      const { userId, accountId } = req.params;
      const nextMembership = await UserAccountMembership.remove(userId, accountId);
      const user = await User.findById(userId);
      res.json({
        success: true,
        data: {
          user,
          nextMembership,
        },
        message: 'User account access removed',
      });
    } catch (error) {
      next(error);
    }
  }

  static async listAccountSites(req, res, next) {
    try {
      const { accountId } = req.params;
      const sites = await Site.listByAccountId(accountId);
      res.json({
        success: true,
        data: sites,
      });
    } catch (error) {
      next(error);
    }
  }
}

