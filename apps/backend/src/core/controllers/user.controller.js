import { User } from '../models/User.js';
import { logger } from '../../utils/logger.ts';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { resolveTargetUserId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';

/** The profile a request reads or edits, in the request's account. */
async function findTargetUser(req) {
  return User.findById(await resolveTargetUserId(req), { accountId: req.user.accountId });
}

export class UserController {
  /**
   * GET /api/v1/user
   * The signed-in person in the request's account. Platform staff inside an account get
   * that account's preferred member (the owner).
   */
  static async getCurrentUser(req, res, next) {
    try {
      res.json({ success: true, data: await findTargetUser(req) });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Error fetching user');
      next(error);
    }
  }

  /**
   * PUT /api/v1/user/default-account
   * The account new sessions land in. Switching accounts in one tab doesn't move other tabs:
   * each sends its own account with every request.
   */
  static async setDefaultAccount(req, res, next) {
    try {
      if (req.user.isPlatformStaff) {
        throw new ForbiddenError('Platform admins open customer accounts from the console');
      }
      const accountId = String(req.body?.accountId || '').trim();
      if (!accountId) {
        throw new BadRequestError('accountId is required');
      }

      const membership = await UserAccountMembership.findByUserAndAccount(req.user.id, accountId);
      const blockReason = UserAccountMembership.blockReason(membership);
      if (blockReason) {
        throw new BadRequestError(blockReason);
      }
      await UserAccountMembership.setDefault(req.user.id, accountId);
      res.json({ success: true, data: await User.findById(req.user.id, { accountId }), message: 'Default account updated' });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/user/preferences
   * Update user-level preferences only (timezone).
   * Account-level settings are handled by PATCH /api/v1/account/settings.
   */
  static async updatePreferences(req, res, next) {
    try {
      const userId = await resolveTargetUserId(req);
      const { timezone } = req.body;

      if (timezone === undefined) {
        throw new BadRequestError('No valid user preference fields provided');
      }
      try {
        Intl.DateTimeFormat(undefined, { timeZone: timezone });
      } catch {
        throw new BadRequestError('Invalid timezone format. Please use IANA timezone format (e.g., America/New_York)');
      }

      await User.update(userId, { timezone });
      res.json({ success: true, data: await findTargetUser(req), message: 'Preferences updated successfully' });
    } catch (error) {
      logger.error({ error: error.message, stack: error.stack, userId: req.user?.id }, 'Error updating preferences');
      next(error);
    }
  }

  /**
   * PATCH /api/v1/user/profile
   * Update the user's own name. Account details are edited through /api/v1/account/profile.
   */
  static async updateProfile(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.profile.edit');
      const userId = await resolveTargetUserId(req);

      const firstName = String(req.body?.firstName ?? '').trim();
      const lastName = String(req.body?.lastName ?? '').trim();
      if (!firstName || !lastName) {
        throw new BadRequestError('First name and last name are required');
      }

      await User.update(userId, { firstName, lastName });
      res.json({ success: true, data: await findTargetUser(req), message: 'Profile updated successfully' });
    } catch (error) {
      logger.error(
        { error: error.message, stack: error.stack, userId: req.user?.id },
        'Error updating user profile'
      );
      next(error);
    }
  }
}
