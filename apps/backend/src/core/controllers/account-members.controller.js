import { Site } from '../models/Site.js';
import { AccountProvisioningService } from '../services/account-provisioning.service.js';
import { AccountMembersService } from '../services/account-members.service.js';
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

function actorOf(req) {
  return { userId: req.user.id, isPlatformStaff: Boolean(req.user.isPlatformStaff) };
}

/**
 * The people in an account (users.*). Serves the account's Users page and Account Settings,
 * for the account's own members and for platform staff working inside the account.
 */
export class AccountMembersController {
  static async listMembers(req, res, next) {
    try {
      await requirePermission(req, 'users.view');
      const accountId = await requireAccountId(req);
      res.json({ success: true, data: await AccountMembersService.listMembers(accountId) });
    } catch (error) {
      next(error);
    }
  }

  /** Sites a member can be assigned to. */
  static async listSites(req, res, next) {
    try {
      await requirePermission(req, 'users.view');
      const accountId = await requireAccountId(req);
      res.json({ success: true, data: await Site.listByAccountId(accountId) });
    } catch (error) {
      next(error);
    }
  }

  static async createMember(req, res, next) {
    try {
      await requirePermission(req, 'users.edit');
      const accountId = await requireAccountId(req);
      const { userId, addedExistingUser, inviteWarning } = await AccountProvisioningService.createMember({
        ...(req.body || {}),
        accountId,
        actor: actorOf(req),
      });
      res.status(201).json({
        success: true,
        data: await AccountMembersService.getMember(accountId, userId),
        addedExistingUser,
        message: addedExistingUser ? 'Existing user added to this account' : 'User created successfully',
        ...(inviteWarning ? { warning: inviteWarning } : {}),
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateMember(req, res, next) {
    try {
      await requirePermission(req, 'users.edit');
      const accountId = await requireAccountId(req);
      const { member, warning } = await AccountMembersService.updateMember({
        accountId,
        userId: req.params.userId,
        patch: req.body || {},
        actor: actorOf(req),
      });
      res.json({ success: true, data: member, message: 'User updated successfully', ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  static async deleteMember(req, res, next) {
    try {
      await requirePermission(req, 'users.delete');
      const accountId = await requireAccountId(req);
      const result = await AccountMembersService.removeMember({
        accountId,
        userId: req.params.userId,
        removedByUserId: req.user.id,
      });
      res.json({ success: true, data: result, message: 'User removed successfully' });
    } catch (error) {
      next(error);
    }
  }

  static async transferOwnership(req, res, next) {
    try {
      await requirePermission(req, 'users.edit');
      const accountId = await requireAccountId(req);
      const { newOwnerUserId } = req.body || {};
      if (!newOwnerUserId) {
        throw new BadRequestError('newOwnerUserId is required');
      }
      const transfer = await AccountProvisioningService.transferOwnership({ accountId, newOwnerUserId, actor: actorOf(req) });
      res.json({
        success: true,
        data: await AccountMembersService.getMember(accountId, transfer.newOwnerId),
        message: 'Ownership transferred successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async sendPortalInvite(req, res, next) {
    try {
      await requirePermission(req, 'users.edit');
      const accountId = await requireAccountId(req);
      const result = await AccountProvisioningService.sendMemberPortalInvite({
        accountId,
        userId: req.params.userId,
        createdByUserId: req.user.id,
      });
      res.json({
        success: true,
        data: await AccountMembersService.getMember(accountId, result.userId),
        message: 'Portal invite sent successfully',
      });
    } catch (error) {
      next(error);
    }
  }
}
