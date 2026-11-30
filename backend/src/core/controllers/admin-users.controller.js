import { randomUUID } from 'node:crypto';
import { User, USER_ROLE_VALUES } from '../models/User.js';
import { Interaction } from '../models/Interaction.js';
import { query } from '../../config/database.js';
import { BadRequestError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { hashPassword } from '../services/auth.service.js';
import { UserAccountMembership } from '../models/UserAccountMembership.js';
import { Site } from '../models/Site.js';
import { UserLifecycleService } from '../services/user-lifecycle.service.js';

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
        // Count calls for each user
        const callCountResult = await query(
          'SELECT COUNT(*) as count FROM interactions WHERE user_id = $1',
          [user.id]
        );
        
        // Get settings status
        const userDetail = await User.findById(user.id);
        
        return {
          ...user,
          callCount: parseInt(callCountResult.rows[0].count, 10),
          hasOpenAISettings: userDetail.openaiSettings?.hasApiKey || false,
          hasFreePBXSettings: userDetail.freepbxSettings?.enabled || false,
          hasTwilioSettings: Boolean(userDetail.twilioSettings),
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
      
      // Get call count
      const callCountResult = await query(
        'SELECT COUNT(*) as count FROM interactions WHERE user_id = $1',
        [userId]
      );
      
      const enhancedUser = {
        ...user,
        callCount: parseInt(callCountResult.rows[0].count, 10),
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
   * GET /api/v1/admin/users/:userId/calls
   * Get calls for specific user (admin access)
   */
  static async getUserCalls(req, res, next) {
    try {
      const { userId } = req.params;
      const { limit = 50, offset = 0, status } = req.query;
      
      console.log(`\n📞 Admin fetching calls for user: ${userId}`);
      
      const calls = await Interaction.findByUserId(userId, {
        limit: parseInt(limit, 10),
        offset: parseInt(offset, 10),
        status,
      });
      
      console.log(`✅ Found ${calls.length} calls for user ${userId}`);
      logger.info({ 
        adminId: req.user.id, 
        targetUserId: userId, 
        callCount: calls.length 
      }, 'Admin accessed user calls');
      
      res.json({
        success: true,
        data: calls,
        pagination: {
          limit: parseInt(limit, 10),
          offset: parseInt(offset, 10),
          count: calls.length,
        },
      });
    } catch (error) {
      console.error('❌ Error fetching user calls:', error.message);
      logger.error({ 
        error: error.message, 
        userId: req.params.userId,
        adminId: req.user?.id 
      }, 'Error fetching user calls');
      next(error);
    }
  }

  /**
   * DELETE /api/v1/admin/users/:userId
   * Delete a user (removes from both Supabase Auth and database)
   */
  static async deleteUser(req, res, next) {
    try {
      const { userId } = req.params;
      
      console.log(`\n🗑️  Admin deleting user: ${userId}`);
      
      // Prevent admin from deleting themselves
      if (userId === req.user.id) {
        throw new BadRequestError('You cannot delete your own account');
      }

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
        message: `User ${result.email} and ${result.deletedCounts.interactions || 0} associated calls have been deleted`,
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
   * Create a new user (Supabase Auth + public.users)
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
   * Update capability flags (Super Admin only).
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

