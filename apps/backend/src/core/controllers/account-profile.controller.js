import { Account } from '../models/Account.js';
import { BadRequestError } from '../../utils/errors.ts';
import { resolveTargetAccountId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';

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

      await Account.update(accountId, req.body || {});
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
