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
import { requireSuperAdmin } from '../middleware/admin.middleware.js';
import { requirePerm } from '../utils/require-permission.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();

// All admin routes require authentication
router.use(authenticate);

// User management routes
router.get('/users', requireSuperAdmin, AdminUsersController.listUsers);
router.get('/users/:userId', requireSuperAdmin, AdminUsersController.getUser);
router.post('/users', requireSuperAdmin, AdminUsersController.createUser);
router.patch('/users/:userId/role', requireSuperAdmin, AdminUsersController.updateUserRole);
router.patch('/users/:userId/access', requireSuperAdmin, AdminUsersController.updateUserAccess);
router.delete('/users/:userId', requireSuperAdmin, AdminUsersController.deleteUser);
router.get('/users/:userId/calls', requireSuperAdmin, AdminUsersController.getUserCalls);
router.get('/users/:userId/memberships', requireSuperAdmin, AdminUsersController.listUserMemberships);
router.put(
  '/users/:userId/memberships',
  requireSuperAdmin,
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
  requireSuperAdmin,
  [
    param('userId').isUUID().withMessage('Invalid user id'),
    param('accountId').isUUID().withMessage('Invalid account id'),
  ],
  AdminUsersController.removeUserMembership
);
router.get(
  '/accounts/:accountId/sites-for-users',
  requireSuperAdmin,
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
    body('account.pbxPlatform').optional().isIn(['freepbx', 'asterisk']).withMessage('Invalid PBX platform'),
    body('site.name').optional().isString().trim().notEmpty().withMessage('Primary site name cannot be empty'),
    body('serverId').optional({ nullable: true }).isUUID().withMessage('Invalid server id'),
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

// Permission management routes
router.get('/permissions', requirePerm('permissions.view'), AdminPermissionsController.getFullMatrix);
router.put('/permissions/roles/:role', requirePerm('permissions.edit'), AdminPermissionsController.saveRolePermissions);
router.get('/permissions/users/:userId/overrides', requirePerm('permissions.view'), AdminPermissionsController.getUserOverrides);
router.put('/permissions/users/:userId/overrides', requirePerm('permissions.edit'), AdminPermissionsController.saveUserOverrides);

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

// Health snapshots (bulk FreePBX overview)
router.get('/health-snapshots', requirePerm('bulk_freepbx.view'), async (req, res, next) => {
  try {
    const { getPool } = await import('../config/database.js');
    const pool = getPool();
    const result = await pool.query(
      `SELECT s.account_id, s.data, s.status, s.error_message, s.checked_at,
              a.name AS account_name,
              u.id AS owner_user_id,
              u.email AS owner_email,
              COALESCE((a.freepbx_settings->>'enabled')::boolean, false) AS freepbx_enabled
       FROM system_health_snapshots s
       JOIN accounts a ON a.id = s.account_id
       LEFT JOIN users u ON u.account_id = a.id AND u.role IN ('account_owner','super_admin')
       WHERE s.check_type = 'combined'
       ORDER BY a.name`
    );
    res.json({ ok: true, snapshots: result.rows });
  } catch (err) {
    next(err);
  }
});

export default router;

