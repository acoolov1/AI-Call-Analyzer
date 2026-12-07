import { Permission } from '../models/Permission.js';
import { USER_ROLE_VALUES } from '../models/User.js';
import { BadRequestError } from '../../utils/errors.ts';

const EDITABLE_ROLES = USER_ROLE_VALUES.filter((r) => r !== 'super_admin');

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

  static async getUserOverrides(req, res, next) {
    try {
      const { userId } = req.params;
      if (!userId) throw new BadRequestError('userId is required');

      const overrides = await Permission.listUserOverrides(userId);
      res.json({ success: true, data: overrides });
    } catch (error) {
      next(error);
    }
  }

  static async saveUserOverrides(req, res, next) {
    try {
      const { userId } = req.params;
      if (!userId) throw new BadRequestError('userId is required');

      const { overrides } = req.body;
      if (!Array.isArray(overrides)) {
        throw new BadRequestError('overrides must be an array of { permissionId, granted }');
      }

      await Permission.setUserOverrides(userId, overrides);
      const updated = await Permission.listUserOverrides(userId);
      res.json({
        success: true,
        data: updated,
        message: 'User permission overrides updated',
      });
    } catch (error) {
      next(error);
    }
  }
}
