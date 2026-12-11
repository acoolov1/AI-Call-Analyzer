import express from 'express';
import { ACCOUNT_ROLES } from '@wisecall/types/catalog';
import { body, param } from 'express-validator';
import { AdminUsersController } from '../core/controllers/admin-users.controller.js';
import { AdminStaffController } from '../core/controllers/admin-staff.controller.js';
import { AdminSystemController } from '../core/controllers/admin-system.controller.js';
import { AdminDatabaseController } from '../core/controllers/admin-database.controller.js';
import { AdminFilesystemController } from '../core/controllers/admin-filesystem.controller.js';
import { AdminFirewallController } from '../core/controllers/admin-firewall.controller.js';
import { AdminAccountsController } from '../core/controllers/admin-accounts.controller.js';
import { AdminSitesController } from '../core/controllers/admin-sites.controller.js';
import { AdminPermissionsController } from '../core/controllers/admin-permissions.controller.js';
import { GlobalSettingsController } from '../core/controllers/global-settings.controller.js';
import { requireSuperAdmin } from '../middleware/admin.middleware.js';
import { requirePerm } from '../utils/require-permission.ts';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();

// All admin routes require authentication
router.use(authenticate);

const statusBody = [
  param('userId').isUUID().withMessage('Invalid user id'),
  body('status').isIn(['active', 'inactive']).withMessage('Status must be active or inactive'),
];

// Customer users across accounts (console Users page)
router.get('/users', requirePerm('customer_users.view'), AdminUsersController.listUsers);
router.get('/users/:userId', requirePerm('customer_users.view'), AdminUsersController.getUser);
router.patch('/users/:userId/status', requirePerm('customer_users.edit'), statusBody, AdminUsersController.updateUserStatus);
router.delete('/users/:userId', requirePerm('customer_users.delete'), AdminUsersController.deleteUser);
router.get('/users/:userId/memberships', requirePerm('customer_users.view'), AdminUsersController.listUserMemberships);
router.put(
  '/users/:userId/memberships',
  requirePerm('customer_users.edit'),
  [
    param('userId').isUUID().withMessage('Invalid user id'),
    body('accountId').isUUID().withMessage('Valid account id is required'),
    body('siteId').optional({ nullable: true }).isUUID().withMessage('Invalid site id'),
    body('role').isIn(ACCOUNT_ROLES).withMessage('Invalid account member role'),
  ],
  AdminUsersController.upsertUserMembership
);
router.delete(
  '/users/:userId/memberships/:accountId',
  requirePerm('customer_users.edit'),
  [
    param('userId').isUUID().withMessage('Invalid user id'),
    param('accountId').isUUID().withMessage('Invalid account id'),
  ],
  AdminUsersController.removeUserMembership
);
router.get(
  '/accounts/:accountId/sites-for-users',
  requirePerm('customer_users.view'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminUsersController.listAccountSites
);

// Platform staff (console Admins page). Super admins can only be managed by a super admin.
router.get('/staff', requirePerm('admins.view'), AdminStaffController.listStaff);
router.post(
  '/staff',
  requirePerm('admins.edit'),
  [
    body('email').isEmail().withMessage('A valid email is required'),
    body('password').isString().isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
    body('role').isIn(['admin', 'super_admin']).withMessage('Role must be admin or super_admin'),
  ],
  AdminStaffController.createStaff
);
router.patch('/staff/:userId/status', requirePerm('admins.edit'), statusBody, AdminStaffController.updateStaffStatus);
router.delete('/staff/:userId', requirePerm('admins.delete'), AdminStaffController.deleteStaff);

// Account-first admin routes
router.get('/accounts', requirePerm('accounts.view'), AdminAccountsController.listAccounts);
router.post(
  '/accounts',
  requirePerm('accounts.edit'),
  [
    body('account.name').isString().trim().notEmpty().withMessage('Account name is required'),
    body('site.name').optional().isString().trim().notEmpty().withMessage('Primary site name cannot be empty'),
    body('serverId').optional({ nullable: true }).isUUID().withMessage('Invalid server id'),
    body('owner.firstName', 'Owner first name is required').isString().bail().trim().notEmpty(),
    body('owner.lastName', 'Owner last name is required').isString().bail().trim().notEmpty(),
    body('owner.canUseApp').optional().isBoolean().withMessage('Owner portal access must be true or false'),
    body('owner.email')
      .optional({ values: 'falsy' })
      .isEmail()
      .withMessage('Owner email must be a valid email address'),
    body('owner.email').custom((value, { req }) => {
      if (req.body?.owner?.canUseApp === true && !String(value || '').trim()) {
        throw new Error('Owner email is required for portal access');
      }
      return true;
    }),
  ],
  AdminAccountsController.createAccount
);
router.get(
  '/accounts/:accountId',
  requirePerm('accounts.view'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminAccountsController.getAccount
);
router.patch(
  '/accounts/:accountId',
  requirePerm('accounts.edit'),
  [
    param('accountId').isUUID().withMessage('Invalid account id'),
    body('subscriptionTier').optional().isIn(['free', 'starter', 'pro', 'enterprise']).withMessage('Invalid plan'),
    body('status').optional().isIn(['active', 'inactive']).withMessage('Invalid account status'),
  ],
  AdminAccountsController.updateAccount
);
router.post(
  '/accounts/:accountId/deactivate',
  requirePerm('accounts.edit'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminAccountsController.deactivateAccount
);
router.post(
  '/accounts/:accountId/reactivate',
  requirePerm('accounts.edit'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminAccountsController.reactivateAccount
);
router.delete(
  '/accounts/:accountId',
  requirePerm('accounts.delete'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminAccountsController.deleteAccount
);
router.get(
  '/accounts/:accountId/sites',
  requirePerm('accounts.view'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminSitesController.listSites
);

// Public self-service sign-up switch (super admin only)
router.get('/signup-settings', requireSuperAdmin, GlobalSettingsController.getSignupSettings);
router.patch('/signup-settings', requireSuperAdmin, GlobalSettingsController.updateSignupSettings);

// Permission management routes
router.get('/permissions', requirePerm('permissions.view'), AdminPermissionsController.getFullMatrix);
router.put('/permissions/roles/:role', requirePerm('permissions.edit'), AdminPermissionsController.saveRolePermissions);
router.get(
  '/accounts/:accountId/members/:userId/overrides',
  requirePerm('permissions.view'),
  [param('accountId').isUUID().withMessage('Invalid account id'), param('userId').isUUID().withMessage('Invalid user id')],
  AdminPermissionsController.getMemberOverrides
);
router.put(
  '/accounts/:accountId/members/:userId/overrides',
  requirePerm('permissions.edit'),
  [param('accountId').isUUID().withMessage('Invalid account id'), param('userId').isUUID().withMessage('Invalid user id')],
  AdminPermissionsController.saveMemberOverrides
);

// System monitoring routes
router.get('/system', requirePerm('system_monitor.view'), AdminSystemController.getSystemMetrics);
router.get('/system/history', requirePerm('system_monitor.view'), AdminSystemController.getSystemMetricsHistory);

// Database monitoring routes (health, security, schema browser)
router.get('/database', requirePerm('system_monitor.view'), AdminDatabaseController.getDatabaseMetrics);
router.get('/database/table', requirePerm('system_monitor.view'), AdminDatabaseController.getTableDetail);

// Filesystem monitoring routes (project footprint + jailed, metadata-only browser)
router.get('/filesystem', requirePerm('system_monitor.view'), AdminFilesystemController.getFilesystemMetrics);
router.get('/filesystem/dir', requirePerm('system_monitor.view'), AdminFilesystemController.listDirectory);

// Firewall management (ufw) — super-admin only; mutating host firewall is high-risk.
router.get('/firewall', requireSuperAdmin, AdminFirewallController.getStatus);
router.post('/firewall/whitelist', requireSuperAdmin, AdminFirewallController.whitelist);
router.post('/firewall/port', requireSuperAdmin, AdminFirewallController.port);

export default router;

