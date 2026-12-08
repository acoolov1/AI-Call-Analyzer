import { validationResult } from 'express-validator';
import { User } from '../models/User.js';
import { AccountProvisioningService } from '../services/account-provisioning.service.js';
import { AccountMembersService, withUiEmail } from '../services/account-members.service.js';
import { BadRequestError } from '../../utils/errors.ts';

function ensureValid(req) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    throw new BadRequestError(result.array().map((entry) => entry.msg).join(', '));
  }
}

/** Console → account → Settings: an account's people, managed by platform staff. */
export class AdminMembersController {
  static async listAccessibleMembers(req, res, next) {
    try {
      ensureValid(req);
      res.json({ success: true, data: await User.listAccessibleByAccountId(req.params.accountId) });
    } catch (error) {
      next(error);
    }
  }

  static async listPrimaryMembers(req, res, next) {
    try {
      ensureValid(req);
      res.json({ success: true, data: await User.listByAccountId(req.params.accountId) });
    } catch (error) {
      next(error);
    }
  }

  static async createMember(req, res, next) {
    try {
      ensureValid(req);
      const { userId, inviteWarning } = await AccountProvisioningService.createMember({
        ...req.body,
        accountId: req.params.accountId,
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
      ensureValid(req);
      const member = await AccountMembersService.updateMember({
        accountId: req.params.accountId,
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
      ensureValid(req);
      const result = await AccountMembersService.removeMember({
        accountId: req.params.accountId,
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
      ensureValid(req);
      const transfer = await AccountProvisioningService.transferOwnership({
        accountId: req.params.accountId,
        newOwnerUserId: req.body.newOwnerUserId,
      });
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
      ensureValid(req);
      const result = await AccountProvisioningService.sendMemberPortalInvite({
        accountId: req.params.accountId,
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
