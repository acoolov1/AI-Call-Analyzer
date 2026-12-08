import { User } from '../models/User.js';
import { AccountProvisioningService } from '../services/account-provisioning.service.js';
import { AccountMembersService, withUiEmail } from '../services/account-members.service.js';
import { BadRequestError } from '../../utils/errors.ts';
import { resolveTargetAccountId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';

async function requireAccountId(req) {
  const accountId = await resolveTargetAccountId(req);
  if (!accountId) {
    throw new BadRequestError('No account context available');
  }
  return accountId;
}

/** Account Settings → Users: everyone with access to the account (account_settings.users.*). */
export class AccountMembersController {
  static async listMembers(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.view');
      const accountId = await requireAccountId(req);
      res.json({ success: true, data: await User.listAccessibleByAccountId(accountId) });
    } catch (error) {
      next(error);
    }
  }

  static async createMember(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.edit');
      const accountId = await requireAccountId(req);
      const { userId, inviteWarning } = await AccountProvisioningService.createMember({
        ...(req.body || {}),
        accountId,
        createdByUserId: req.user.id,
      });
      res.status(201).json({
        success: true,
        data: withUiEmail(await User.findById(userId)),
        message: 'Member created successfully',
        ...(inviteWarning ? { warning: inviteWarning } : {}),
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateMember(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.edit');
      const accountId = await requireAccountId(req);
      const member = await AccountMembersService.updateMember({
        accountId,
        userId: req.params.userId,
        patch: req.body || {},
      });
      res.json({ success: true, data: member, message: 'Member updated successfully' });
    } catch (error) {
      next(error);
    }
  }

  static async deleteMember(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.delete');
      const accountId = await requireAccountId(req);
      const result = await AccountMembersService.removeMember({
        accountId,
        userId: req.params.userId,
        removedByUserId: req.user.id,
      });
      res.json({ success: true, data: result, message: 'Member removed successfully' });
    } catch (error) {
      next(error);
    }
  }

  static async transferOwnership(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.edit');
      const accountId = await requireAccountId(req);
      const { newOwnerUserId } = req.body || {};
      if (!newOwnerUserId) {
        throw new BadRequestError('newOwnerUserId is required');
      }
      const transfer = await AccountProvisioningService.transferOwnership({ accountId, newOwnerUserId });
      res.json({
        success: true,
        data: await User.findById(transfer.newOwnerId),
        message: 'Ownership transferred successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async sendPortalInvite(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.users.edit');
      const accountId = await requireAccountId(req);
      const result = await AccountProvisioningService.sendMemberPortalInvite({
        accountId,
        userId: req.params.userId,
        createdByUserId: req.user.id,
      });
      res.json({
        success: true,
        data: await User.findById(result.userId),
        message: 'Portal invite sent successfully',
      });
    } catch (error) {
      next(error);
    }
  }
}
