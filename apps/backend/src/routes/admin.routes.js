import express from 'express';
import { body, param } from 'express-validator';
import { AdminUsersController } from '../core/controllers/admin-users.controller.js';
import { AdminSystemController } from '../core/controllers/admin-system.controller.js';
import { AdminDatabaseController } from '../core/controllers/admin-database.controller.js';
import { AdminFilesystemController } from '../core/controllers/admin-filesystem.controller.js';
import { AdminFirewallController } from '../core/controllers/admin-firewall.controller.js';
import { AdminAccountsController } from '../core/controllers/admin-accounts.controller.js';
import { AdminSitesController } from '../core/controllers/admin-sites.controller.js';
import { AdminMembersController } from '../core/controllers/admin-members.controller.js';
import { AdminPermissionsController } from '../core/controllers/admin-permissions.controller.js';
import { GlobalSettingsController } from '../core/controllers/global-settings.controller.js';
import { requireSuperAdmin } from '../middleware/admin.middleware.js';
import { requirePerm } from '../utils/require-permission.ts';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();

// All admin routes require authentication
router.use(authenticate);

// User management routes (managing platform staff is limited to super admins in the controller)
router.get('/users', requirePerm('accounts.view'), AdminUsersController.listUsers);
router.get('/users/:userId', requirePerm('accounts.view'), AdminUsersController.getUser);
router.post('/users', requirePerm('accounts.edit'), AdminUsersController.createUser);
router.patch('/users/:userId/access', requirePerm('accounts.edit'), AdminUsersController.updateUserAccess);
router.delete('/users/:userId', requirePerm('accounts.delete'), AdminUsersController.deleteUser);
router.get('/users/:userId/memberships', requirePerm('accounts.view'), AdminUsersController.listUserMemberships);
router.put(
  '/users/:userId/memberships',
  requirePerm('accounts.edit'),
  [
    param('userId').isUUID().withMessage('Invalid user id'),
    body('accountId').isUUID().withMessage('Valid account id is required'),
    body('siteId').optional({ nullable: true }).isUUID().withMessage('Invalid site id'),
    body('role').isIn(['account_owner', 'account_admin', 'user']).withMessage('Invalid account member role'),
  ],
  AdminUsersController.upsertUserMembership
);
router.delete(
  '/users/:userId/memberships/:accountId',
  requirePerm('accounts.edit'),
  [
    param('userId').isUUID().withMessage('Invalid user id'),
    param('accountId').isUUID().withMessage('Invalid account id'),
  ],
  AdminUsersController.removeUserMembership
);
router.get(
  '/accounts/:accountId/sites-for-users',
  requirePerm('accounts.view'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminUsersController.listAccountSites
);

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
  [param('accountId').isUUID().withMessage('Invalid account id')],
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
  '/accounts/:accountId/members',
  requirePerm('accounts.view'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminMembersController.listAccessibleMembers
);
router.get(
  '/accounts/:accountId/primary-members',
  requirePerm('accounts.view'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminMembersController.listPrimaryMembers
);
router.post(
  '/accounts/:accountId/members',
  requirePerm('accounts.edit'),
  [
    param('accountId').isUUID().withMessage('Invalid account id'),
    body('email')
      .optional({ values: 'falsy' })
      .isEmail()
      .withMessage('Valid member email is required when App access is enabled'),
    body('canUseApp')
      .optional()
      .isBoolean()
      .withMessage('App access must be true or false'),
    body('timezone')
      .optional()
      .isString()
      .custom((value) => {
        try {
          Intl.DateTimeFormat(undefined, { timeZone: value });
          return true;
        } catch {
          throw new Error('Invalid timezone format');
        }
      }),
    body('email').custom((value, { req }) => {
      const canUseApp = req.body?.canUseApp !== false;
      if (canUseApp && !String(value || '').trim()) {
        throw new Error('Valid member email is required when App access is enabled');
      }
      return true;
    }),
    body('role').optional().isIn(['account_owner', 'account_admin', 'user']).withMessage('Invalid member role'),
    body('siteId').optional({ nullable: true }).isUUID().withMessage('Invalid site id'),
  ],
  AdminMembersController.createMember
);
router.patch(
  '/accounts/:accountId/members/:userId',
  requirePerm('accounts.edit'),
  [
    param('accountId').isUUID().withMessage('Invalid account id'),
    param('userId').isUUID().withMessage('Invalid user id'),
    body('email')
      .optional({ values: 'falsy' })
      .isEmail()
      .withMessage('Valid member email is required when App access is enabled'),
    body('canUseApp')
      .optional()
      .isBoolean()
      .withMessage('App access must be true or false'),
    body('timezone')
      .optional()
      .isString()
      .custom((value) => {
        try {
          Intl.DateTimeFormat(undefined, { timeZone: value });
          return true;
        } catch {
          throw new Error('Invalid timezone format');
        }
      }),
    body('role').optional().isIn(['account_owner', 'account_admin', 'user']).withMessage('Invalid member role'),
    body('siteId').optional({ nullable: true }).isUUID().withMessage('Invalid site id'),
  ],
  AdminMembersController.updateMember
);
router.delete(
  '/accounts/:accountId/members/:userId',
  requirePerm('accounts.delete'),
  [
    param('accountId').isUUID().withMessage('Invalid account id'),
    param('userId').isUUID().withMessage('Invalid user id'),
  ],
  AdminMembersController.deleteMember
);
router.post(
  '/accounts/:accountId/transfer-ownership',
  requirePerm('accounts.edit'),
  [
    param('accountId').isUUID().withMessage('Invalid account id'),
    body('newOwnerUserId').isUUID().withMessage('Valid new owner user id is required'),
  ],
  AdminMembersController.transferOwnership
);
router.post(
  '/accounts/:accountId/members/:userId/send-portal-invite',
  requirePerm('accounts.edit'),
  [
    param('accountId').isUUID().withMessage('Invalid account id'),
    param('userId').isUUID().withMessage('Invalid user id'),
  ],
  AdminMembersController.sendPortalInvite
);
router.get(
  '/accounts/:accountId/sites',
  requirePerm('accounts.view'),
  [param('accountId').isUUID().withMessage('Invalid account id')],
  AdminSitesController.listSites
);
router.post(
  '/accounts/:accountId/sites',
  requirePerm('accounts.edit'),
  [
    param('accountId').isUUID().withMessage('Invalid account id'),
    body('name').isString().trim().notEmpty().withMessage('Site name is required'),
  ],
  AdminSitesController.createSite
);
router.patch(
  '/sites/:siteId',
  requirePerm('accounts.edit'),
  [param('siteId').isUUID().withMessage('Invalid site id')],
  AdminSitesController.updateSite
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

