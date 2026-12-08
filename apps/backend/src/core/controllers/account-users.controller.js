import { User } from '../models/User.js';
import { Site } from '../models/Site.js';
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

/** PBX Users module: users whose default account is this one (users.*). */
export class AccountUsersController {
  static async listUsers(req, res, next) {
    try {
      await requirePermission(req, 'users.view');
      const accountId = await requireAccountId(req);
      res.json({ success: true, data: await User.listByAccountId(accountId) });
    } catch (error) {
      next(error);
    }
  }

  static async listSites(req, res, next) {
    try {
      await requirePermission(req, 'users.view');
      const accountId = await requireAccountId(req);
      res.json({ success: true, data: await Site.listByAccountId(accountId) });
    } catch (error) {
      next(error);
    }
  }

  static async createUser(req, res, next) {
    try {
      await requirePermission(req, 'users.edit');
      const accountId = await requireAccountId(req);
      const { userId, inviteWarning } = await AccountProvisioningService.createMember({
        ...(req.body || {}),
        accountId,
        createdByUserId: req.user.id,
      });
      res.status(201).json({
        success: true,
        data: withUiEmail(await User.findById(userId)),
        message: 'User created successfully',
        ...(inviteWarning ? { warning: inviteWarning } : {}),
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateUser(req, res, next) {
    try {
      await requirePermission(req, 'users.edit');
      const accountId = await requireAccountId(req);
      const user = await AccountMembersService.updateMember({
        accountId,
        userId: req.params.userId,
        patch: req.body || {},
        primaryOnly: true,
      });
      res.json({ success: true, data: user, message: 'User updated successfully' });
    } catch (error) {
      next(error);
    }
  }

  static async deleteUser(req, res, next) {
    try {
      await requirePermission(req, 'users.delete');
      const accountId = await requireAccountId(req);
      const result = await AccountMembersService.removeMember({
        accountId,
        userId: req.params.userId,
        removedByUserId: req.user.id,
        primaryOnly: true,
      });
      res.json({ success: true, data: result, message: 'User removed successfully' });
    } catch (error) {
      next(error);
    }
  }
}
