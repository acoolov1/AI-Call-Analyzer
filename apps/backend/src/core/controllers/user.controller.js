import { User } from '../models/User.js';
import { logger } from '../../utils/logger.ts';
import { ForbiddenError } from '../../utils/errors.ts';
import { decryptSecret } from '../../utils/crypto.ts';
import { AccountSettings } from '../models/AccountSettings.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { resolveTargetUserId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';
import { isPlatformRole } from '../../utils/roles.ts';

export class UserController {
  static getTargetUserId(req) {
    const requestedUserId = req.query.userId;
    
    if (!requestedUserId) {
      return req.user.id;
    }
    
    if (req.user.role !== 'super_admin') {
      throw new ForbiddenError('Only admins can access other users\' settings');
    }
    
    logger.info({ 
      adminId: req.user.id, 
      targetUserId: requestedUserId 
    }, 'Admin accessing another user\'s settings');
    
    return requestedUserId;
  }

  /**
   * GET /api/v1/user
   * Get current authenticated user information
   * Supports ?userId=xxx query param for admins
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
   * Update user contact + company profile fields
   */
  static async updateProfile(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.profile.edit');
      const userId = await resolveTargetUserId(req);

      const {
        firstName, lastName, companyName, phone,
        addressLine1, addressLine2, city, state, postalCode, country,
        first_name, last_name, company_name, address_line1, address_line2, postal_code,
      } = req.body || {};

      const normalized = {
        first_name: (typeof firstName === 'string' ? firstName : first_name) ?? '',
        last_name: (typeof lastName === 'string' ? lastName : last_name) ?? '',
        company_name: (typeof companyName === 'string' ? companyName : company_name) ?? '',
        phone: phone ?? '',
        address_line1: (typeof addressLine1 === 'string' ? addressLine1 : address_line1) ?? '',
        address_line2: (typeof addressLine2 === 'string' ? addressLine2 : address_line2) ?? null,
        city: city ?? '',
        state: state ?? '',
        postal_code: (typeof postalCode === 'string' ? postalCode : postal_code) ?? '',
        country: country ?? '',
      };

      const requiredFields = [
        ['first_name', normalized.first_name],
        ['last_name', normalized.last_name],
        ['company_name', normalized.company_name],
        ['phone', normalized.phone],
        ['address_line1', normalized.address_line1],
        ['city', normalized.city],
        ['state', normalized.state],
        ['postal_code', normalized.postal_code],
        ['country', normalized.country],
      ];

      for (const [key, value] of requiredFields) {
        if (typeof value !== 'string' || value.trim().length === 0) {
          return res.status(400).json({
            success: false,
            message: `${key} is required`,
          });
        }
      }

      const updates = {
        first_name: normalized.first_name.trim(),
        last_name: normalized.last_name.trim(),
        company_name: normalized.company_name.trim(),
        phone: String(normalized.phone).trim(),
        address_line1: normalized.address_line1.trim(),
        address_line2:
          typeof normalized.address_line2 === 'string' && normalized.address_line2.trim().length > 0
            ? normalized.address_line2.trim()
            : null,
        city: String(normalized.city).trim(),
        state: String(normalized.state).trim(),
        postal_code: normalized.postal_code.trim(),
        country: String(normalized.country).trim(),
      };

      const user = await User.update(userId, updates);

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
