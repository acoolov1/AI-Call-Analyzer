import { randomUUID } from 'node:crypto';
import { validationResult } from 'express-validator';
import { User } from '../models/User.js';
import { query } from '../../config/database.ts';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors.ts';
import { logger } from '../../utils/logger.ts';
import { hashPassword } from '../services/auth.service.js';
import { UserLifecycleService } from '../services/user-lifecycle.service.js';

function ensureValid(req) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    throw new BadRequestError(result.array().map((entry) => entry.msg).join(', '));
  }
}

/** A staff member other than the caller. Super admins are protected: never deactivated or deleted here. */
async function findManageableStaff(req, userId) {
  if (userId === req.user.id) {
    throw new BadRequestError('You cannot change your own staff account here');
  }
  const user = await User.findById(userId);
  if (!user.platformRole) {
    throw new NotFoundError('Staff member');
  }
  if (user.platformRole === 'super_admin') {
    throw new BadRequestError('Super admins cannot be deactivated or deleted');
  }
  return user;
}

/** Console Admins page: platform staff (admins.*). */
export class AdminStaffController {
  static async listStaff(req, res, next) {
    try {
      res.json({ success: true, data: await User.listStaff() });
    } catch (error) {
      next(error);
    }
  }

  static async createStaff(req, res, next) {
    try {
      ensureValid(req);
      const { password, role } = req.body;
      if (role === 'super_admin' && req.user.role !== 'super_admin') {
        throw new ForbiddenError('Only a super admin can create another super admin');
      }

      const email = req.body.email.trim().toLowerCase();
      if (await User.findAuthByEmail(email)) {
        throw new BadRequestError('A user with this email already exists');
      }

      // Staff created here are considered email-confirmed.
      const userId = randomUUID();
      await query(
        `INSERT INTO users (id, email, platform_role, status, password_hash, email_confirmed_at, timezone, created_at, updated_at)
         VALUES ($1, $2, $3, 'active', $4, NOW(), 'UTC', NOW(), NOW())`,
        [userId, email, role, await hashPassword(password)]
      );

      logger.info({ adminId: req.user.id, userId, role }, 'Platform staff created');
      res.status(201).json({ success: true, data: await User.findById(userId), message: 'Staff member created' });
    } catch (error) {
      next(error);
    }
  }

  /** Activate or deactivate a staff member. Takes effect on their next request. */
  static async updateStaffStatus(req, res, next) {
    try {
      ensureValid(req);
      const { userId } = req.params;
      await findManageableStaff(req, userId);
      await User.update(userId, { status: req.body.status });
      logger.info({ adminId: req.user.id, userId, status: req.body.status }, 'Staff status changed');
      res.json({
        success: true,
        data: await User.findById(userId),
        message: req.body.status === 'active' ? 'Staff member activated' : 'Staff member deactivated',
      });
    } catch (error) {
      next(error);
    }
  }

  static async deleteStaff(req, res, next) {
    try {
      const { userId } = req.params;
      await findManageableStaff(req, userId);
      const result = await UserLifecycleService.deleteUser(userId, { deletedByUserId: req.user.id });
      res.json({ success: true, data: result, message: `Staff member ${result.email} has been deleted` });
    } catch (error) {
      next(error);
    }
  }
}
