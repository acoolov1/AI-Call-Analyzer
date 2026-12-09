import { User } from '../models/User.js';
import { logger } from '../../utils/logger.ts';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { decryptSecret } from '../../utils/crypto.ts';
import { AccountSettings } from '../models/AccountSettings.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { resolveTargetUserId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';
import { isPlatformRole } from '../../utils/roles.ts';

export class UserController {
  /**
   * GET /api/v1/user
   * Get current authenticated user information
   * Platform admins can pass ?accountId= to get that account's primary user
   */
  static async getCurrentUser(req, res, next) {
    try {
      const userId = await resolveTargetUserId(req);
      const requestedAccountId = isPlatformRole(req.user?.role)
        ? null
        : (String(req.query?.accountId || '').trim() || null);

      if (requestedAccountId) {
        await UserAccountMembership.switchActiveAccount(userId, requestedAccountId, { persistDefault: false });
      }

      const user = await User.findById(userId);

      res.json({
        success: true,
        data: user,
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Error fetching user');
      next(error);
    }
  }

  static async switchAccount(req, res, next) {
    try {
      const accountId = String(req.body?.accountId || '').trim();
      if (!accountId) {
        return res.status(400).json({ success: false, message: 'accountId is required' });
      }

      if (isPlatformRole(req.user?.role)) {
        throw new ForbiddenError('Platform admins open customer accounts from the console');
      }

      await UserAccountMembership.switchActiveAccount(req.user.id, accountId, { persistDefault: false });
      const user = await User.findById(req.user.id);
      res.json({
        success: true,
        data: user,
        message: 'Account switched successfully',
      });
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

      if (timezone) {
        try {
          Intl.DateTimeFormat(undefined, { timeZone: timezone });
        } catch {
          return res.status(400).json({
            success: false,
            message: 'Invalid timezone format. Please use IANA timezone format (e.g., America/New_York)',
          });
        }
      }

      if (timezone === undefined) {
        return res.status(400).json({ success: false, message: 'No valid user preference fields provided' });
      }

      const user = await User.update(userId, { timezone });

      res.json({
        success: true,
        data: user,
        message: 'Preferences updated successfully',
      });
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

      const user = await User.update(userId, { firstName, lastName });

      res.json({
        success: true,
        data: user,
        message: 'Profile updated successfully',
      });
    } catch (error) {
      logger.error(
        { error: error.message, stack: error.stack, userId: req.user?.id },
        'Error updating user profile'
      );
      next(error);
    }
  }
}
