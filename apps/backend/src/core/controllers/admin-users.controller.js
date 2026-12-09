import { randomUUID } from 'node:crypto';
import { validationResult } from 'express-validator';
import { User } from '../models/User.js';
import { query } from '../../config/database.ts';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { logger } from '../../utils/logger.ts';
import { hashPassword } from '../services/auth.service.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { Site } from '../models/Site.js';
import { UserLifecycleService } from '../services/user-lifecycle.service.js';
import { isPlatformRole } from '../../utils/roles.ts';

function ensureValid(req) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    throw new BadRequestError(result.array().map((entry) => entry.msg).join(', '));
  }
}

/** Only a super admin may create, change or remove platform staff (super_admin/admin). */
function ensureCanManage(req, user) {
  if (user.platformRole && req.user?.role !== 'super_admin') {
    throw new ForbiddenError('Super Admin access required to manage platform admins');
  }
}

export class AdminUsersController {
  /**
   * GET /api/v1/admin/users
   * Everyone, with the accounts they belong to.
   */
  static async listUsers(req, res, next) {
    try {
      res.json({ success: true, data: await User.findAll() });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/users/:userId
   */
  static async getUser(req, res, next) {
    try {
      res.json({ success: true, data: await User.findById(req.params.userId) });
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
      ensureCanManage(req, await User.findById(userId));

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
   * Body: email, password, role ('admin' | 'super_admin')
   */
  static async createUser(req, res, next) {
    try {
      const { email, password, role } = req.body || {};

      if (!isPlatformRole(role)) {
        throw new BadRequestError('role must be admin or super_admin');
      }
      ensureCanManage(req, { platformRole: role });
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
        `INSERT INTO users (id, email, platform_role, status, password_hash, email_confirmed_at, timezone, created_at, updated_at)
         VALUES ($1, $2, $3, 'active', $4, NOW(), 'UTC', NOW(), NOW())`,
        [userId, normalizedEmail, role, await hashPassword(password)]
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
   * PATCH /api/v1/admin/users/:userId/status
   * Activate or deactivate a person everywhere. Takes effect on their next request.
   */
  static async updateUserStatus(req, res, next) {
    try {
      ensureValid(req);
      const { userId } = req.params;
      if (userId === req.user.id) {
        throw new BadRequestError('You cannot change your own status');
      }

      const target = await User.findById(userId);
      if (target.platformRole === 'super_admin') {
        throw new BadRequestError('You cannot deactivate a Super Admin');
      }
      ensureCanManage(req, target);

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
      const membership = await UserAccountMembership.upsert({
        userId: req.params.userId,
        accountId,
        siteId: siteId || null,
        role,
        isDefault: isDefault === true,
      });
      res.json({ success: true, data: membership, message: 'User account access updated' });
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
