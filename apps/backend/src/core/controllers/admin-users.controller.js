import { randomUUID } from 'node:crypto';
import { User, USER_ROLE_VALUES } from '../models/User.js';
import { query } from '../../config/database.ts';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { logger } from '../../utils/logger.ts';
import { hashPassword } from '../services/auth.service.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { Site } from '../models/Site.js';
import { UserLifecycleService } from '../services/user-lifecycle.service.js';
import { isPlatformRole } from '../../utils/roles.ts';

/** Only a super admin may create, change or remove platform staff (super_admin/admin). */
function ensureCanManageRole(req, role) {
  if (isPlatformRole(role) && req.user?.role !== 'super_admin') {
    throw new ForbiddenError('Super Admin access required to manage platform admins');
  }
}

export class AdminUsersController {
  /**
   * GET /api/v1/admin/users
   * List all users with their settings status
   */
  static async listUsers(req, res, next) {
    try {
      console.log('\n👥 Admin fetching all users...');
      
      const users = await User.findAll();
      
      // Enhance user data with additional info
      const enhancedUsers = await Promise.all(users.map(async (user) => {
        // Get settings status
        const userDetail = await User.findById(user.id);
        
        return {
          ...user,
          hasOpenAISettings: userDetail.openaiSettings?.hasApiKey || false,
          accounts: (userDetail.accessibleAccounts || []).map((account) => ({
            accountId: account.accountId,
            accountName: account.accountName,
            role: account.role,
            isDefault: account.isDefault,
          })),
        };
      }));

      console.log(`✅ Found ${enhancedUsers.length} users`);
      
      res.json({
        success: true,
        data: enhancedUsers,
      });
    } catch (error) {
      console.error('❌ Error fetching users:', error.message);
      logger.error({ error: error.message }, 'Error fetching users');
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/users/:userId
   * Get specific user details
   */
  static async getUser(req, res, next) {
    try {
      const { userId } = req.params;
      
      console.log(`\n👤 Admin fetching user: ${userId}`);
      
      const user = await User.findById(userId);
      
      const enhancedUser = {
        ...user,
        accountMemberships: user.accessibleAccounts || [],
      };
      
      console.log(`✅ Found user: ${user.email}`);
      
      res.json({
        success: true,
        data: enhancedUser,
      });
    } catch (error) {
      console.error('❌ Error fetching user:', error.message);
      logger.error({ error: error.message, userId: req.params.userId }, 'Error fetching user');
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/users/:userId/role
   * Update user role
   */
  static async updateUserRole(req, res, next) {
    try {
      const { userId } = req.params;
      const { role } = req.body;
      
      console.log(`\n🔧 Admin updating role for user: ${userId} to ${role}`);
      
      if (!role || !USER_ROLE_VALUES.includes(role)) {
        throw new BadRequestError(`Invalid role. Must be one of: ${USER_ROLE_VALUES.join(', ')}`);
      }
      
      // Prevent admin from demoting themselves
      if (userId === req.user.id) {
        throw new BadRequestError('You cannot change your own role');
      }

      // Prevent changing super admin role
      const targetUser = await User.findById(userId);
      if (targetUser.role === 'super_admin') {
        throw new BadRequestError('You cannot change the role of a Super Admin');
      }
      ensureCanManageRole(req, targetUser.role);
      ensureCanManageRole(req, role);
      
      const user = await User.updateRole(userId, role);
      
      console.log(`✅ Updated user role: ${user.email} -> ${role}`);
      logger.info({ 
        adminId: req.user.id, 
        targetUserId: userId, 
        newRole: role 
      }, 'Admin updated user role');
      
      res.json({
        success: true,
        data: user,
        message: `User role updated to ${role}`,
      });
    } catch (error) {
      console.error('❌ Error updating user role:', error.message);
      logger.error({ 
        error: error.message, 
        userId: req.params.userId, 
        adminId: req.user?.id 
      }, 'Error updating user role');
      next(error);
    }
  }

  /**
   * DELETE /api/v1/admin/users/:userId
   * Delete a user (removes from the database)
   */
  static async deleteUser(req, res, next) {
    try {
      const { userId } = req.params;
      
      console.log(`\n🗑️  Admin deleting user: ${userId}`);
      
      // Prevent admin from deleting themselves
      if (userId === req.user.id) {
        throw new BadRequestError('You cannot delete your own account');
      }
      ensureCanManageRole(req, (await User.findById(userId)).role);

      const result = await UserLifecycleService.deleteUser(userId, { deletedByUserId: req.user.id });

      console.log(`✅ Deleted user: ${result.email}`);
      logger.info({
        adminId: req.user.id,
        deletedUserId: userId,
        deletedUserEmail: result.email,
      }, 'Admin deleted user');
      
      res.json({
        success: true,
        data: result,
        message: `User ${result.email} has been deleted`,
      });
    } catch (error) {
      console.error('❌ Error deleting user:', error.message);
      logger.error({ 
        error: error.message, 
        userId: req.params.userId,
        adminId: req.user?.id 
      }, 'Error deleting user');
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/users
   * Create a new user (public.users)
   *
   * Body:
   *  - email
   *  - password
   *  - role: 'admin' | 'user'
   *  - canUseApp: boolean
   */
  static async createUser(req, res, next) {
    try {
      const { email, password, role, canUseApp } = req.body || {};

      if (!email || typeof email !== 'string') {
        throw new BadRequestError('email is required');
      }
      if (!password || typeof password !== 'string' || password.length < 8) {
        throw new BadRequestError('password is required (min 8 chars)');
      }
      if (!role || !USER_ROLE_VALUES.includes(role)) {
        throw new BadRequestError(`role must be one of: ${USER_ROLE_VALUES.join(', ')}`);
      }
      ensureCanManageRole(req, role);

      const resolvedCanUseApp =
        typeof canUseApp === 'boolean'
          ? canUseApp
          : role !== 'admin';

      const normalizedEmail = email.trim().toLowerCase();
      const existing = await User.findAuthByEmail(normalizedEmail);
      if (existing) {
        throw new BadRequestError('A user with this email already exists');
      }

      const userId = randomUUID();
      const passwordHash = await hashPassword(password);

      // Self-hosted auth: the user row in public.users is the source of truth, including the
      // bcrypt password hash. Admin-created users are considered email-confirmed.
      await query(
        `INSERT INTO users (
          id,
          email,
          role,
          can_use_app,
          password_hash,
          email_confirmed_at,
          timezone,
          created_at,
          updated_at
        ) VALUES ($1, $2, $3, $4, $5, NOW(), 'UTC', NOW(), NOW())`,
        [userId, normalizedEmail, role, resolvedCanUseApp, passwordHash]
      );

      const user = await User.findById(userId);

      res.status(201).json({
        success: true,
        data: user,
        message: 'User created successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/users/:userId/access
   * Update capability flags.
   */
  static async updateUserAccess(req, res, next) {
    try {
      const { userId } = req.params;
      const { canUseApp } = req.body || {};

      if (userId === req.user.id) {
        throw new BadRequestError('You cannot change your own access flags');
      }

      const targetUser = await User.findById(userId);
      if (targetUser.role === 'super_admin') {
        throw new BadRequestError('You cannot change access flags for a Super Admin');
      }
      ensureCanManageRole(req, targetUser.role);

      const updates = {};
      if (typeof canUseApp === 'boolean') updates.canUseApp = canUseApp;

      if (Object.keys(updates).length === 0) {
        throw new BadRequestError('No valid fields to update');
      }

      const updated = await User.update(userId, updates);

      res.json({
        success: true,
        data: updated,
        message: 'User access updated',
      });
    } catch (error) {
      next(error);
    }
  }

  static async listUserMemberships(req, res, next) {
    try {
      const { userId } = req.params;
      const memberships = await UserAccountMembership.listByUserId(userId);
      res.json({
        success: true,
        data: memberships,
      });
    } catch (error) {
      next(error);
    }
  }

  static async upsertUserMembership(req, res, next) {
    try {
      const { userId } = req.params;
      const { accountId, siteId, role, isDefault } = req.body || {};

      if (!accountId || typeof accountId !== 'string') {
        throw new BadRequestError('accountId is required');
      }
      if (!role || typeof role !== 'string') {
        throw new BadRequestError('role is required');
      }

      const membership = await UserAccountMembership.upsert({
        userId,
        accountId,
        siteId: typeof siteId === 'string' && siteId.trim() ? siteId.trim() : null,
        role,
        isDefault: isDefault === true,
      });

      const user = await User.findById(userId);
      res.json({
        success: true,
        data: {
          user,
          membership,
        },
        message: 'User account access updated',
      });
    } catch (error) {
      next(error);
    }
  }

  static async removeUserMembership(req, res, next) {
    try {
      const { userId, accountId } = req.params;
      const nextMembership = await UserAccountMembership.remove(userId, accountId);
      const user = await User.findById(userId);
      res.json({
        success: true,
        data: {
          user,
          nextMembership,
        },
        message: 'User account access removed',
      });
    } catch (error) {
      next(error);
    }
  }

  static async listAccountSites(req, res, next) {
    try {
      const { accountId } = req.params;
      const sites = await Site.listByAccountId(accountId);
      res.json({
        success: true,
        data: sites,
      });
    } catch (error) {
      next(error);
    }
  }
}

