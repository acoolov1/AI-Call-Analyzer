import { Account } from '../models/Account.js';
import { BadRequestError } from '../../utils/errors.ts';
import { resolveTargetAccountId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';

const CUSTOMER_EDITABLE_FIELDS = [
  'name', 'billingEmail', 'phone', 'addressLine1', 'addressLine2', 'city', 'state', 'postalCode', 'country',
];

export class AccountProfileController {
  static async getProfile(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.account.view');

      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const account = await Account.findAdminById(accountId);
      res.json({
        success: true,
        data: account,
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateProfile(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.account.edit');

      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      // Plan, status and billing integration fields are platform-managed (console only).
      const body = req.body || {};
      const patch = Object.fromEntries(
        CUSTOMER_EDITABLE_FIELDS.filter((field) => body[field] !== undefined).map((field) => [field, body[field]])
      );
      await Account.update(accountId, patch);
      const account = await Account.findAdminById(accountId);
      res.json({
        success: true,
        data: account,
        message: 'Account updated successfully',
      });
    } catch (error) {
      next(error);
    }
  }
}
