import { validationResult } from 'express-validator';
import { Permission } from '../models/Permission.js';
import { USER_ROLE_VALUES } from '../models/User.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { BadRequestError } from '../../utils/errors.ts';

const EDITABLE_ROLES = USER_ROLE_VALUES.filter((r) => r !== 'super_admin');

function ensureValid(req) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    throw new BadRequestError(result.array().map((entry) => entry.msg).join(', '));
  }
}

async function requireMembership(userId, accountId) {
  const membership = await UserAccountMembership.findByUserAndAccount(userId, accountId);
  if (!membership) {
    throw new BadRequestError('User is not a member of this account');
  }
}

export class AdminPermissionsController {
  static async getFullMatrix(req, res, next) {
    try {
      const matrix = await Permission.getFullMatrix();
      res.json({ success: true, data: matrix });
    } catch (error) {
      next(error);
    }
  }

  static async saveRolePermissions(req, res, next) {
    try {
      const { role } = req.params;
      if (!EDITABLE_ROLES.includes(role)) {
        throw new BadRequestError(
          `Role "${role}" is not editable. Editable roles: ${EDITABLE_ROLES.join(', ')}`
        );
      }

      const { permissionIds } = req.body;
      if (!Array.isArray(permissionIds)) {
        throw new BadRequestError('permissionIds must be an array of UUIDs');
      }

      await Permission.setRolePermissions(role, permissionIds);
      const updated = await Permission.listByRole(role);
      res.json({
        success: true,
        data: updated,
        message: `Permissions updated for ${role}`,
      });
    } catch (error) {
      next(error);
    }
  }

  static async getMemberOverrides(req, res, next) {
    try {
      ensureValid(req);
      const { accountId, userId } = req.params;
      await requireMembership(userId, accountId);
      const overrides = await Permission.listUserOverrides(userId, accountId);
      res.json({ success: true, data: overrides });
    } catch (error) {
      next(error);
    }
  }

  static async saveMemberOverrides(req, res, next) {
    try {
      ensureValid(req);
      const { accountId, userId } = req.params;
      const { overrides } = req.body;
      if (!Array.isArray(overrides)) {
        throw new BadRequestError('overrides must be an array of { permissionId, granted }');
      }
      await requireMembership(userId, accountId);

      await Permission.setUserOverrides(userId, accountId, overrides);
      const updated = await Permission.listUserOverrides(userId, accountId);
      res.json({
        success: true,
        data: updated,
        message: 'Permission overrides updated',
      });
    } catch (error) {
      next(error);
    }
  }
}
