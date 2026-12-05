import express from 'express';
import { UserController } from '../core/controllers/user.controller.js';
import { YealinkProvisionController } from '../core/controllers/yealink-provision.controller.js';
import { GlobalSettingsController } from '../core/controllers/global-settings.controller.js';
import { DevicesController } from '../core/controllers/devices.controller.js';
import { OpenAIController } from '../core/controllers/openai.controller.js';
import { EmailIntegrationController } from '../core/controllers/email-integration.controller.js';
import { AccountSettingsController } from '../core/controllers/account-settings.controller.js';
import { AccountProfileController } from '../core/controllers/account-profile.controller.js';
import { AccountSitesController } from '../core/controllers/account-sites.controller.js';
import { AccountMembersController } from '../core/controllers/account-members.controller.js';
import { AccountUsersController } from '../core/controllers/account-users.controller.js';
import { HomeController } from '../core/controllers/home.controller.js';
import asteriskRoutes from '../pbx/asterisk/routes.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { requireAppAccess } from '../middleware/app-access.middleware.js';
import { apiRateLimiter } from '../middleware/rate-limit.middleware.js';

const router = express.Router();

// Webhook routes (if any) carry their own verification and skip token auth.
router.use((req, res, next) => {
  if (req.path.startsWith('/webhooks/')) {
    return next();
  }
  authenticate(req, res, next);
});

router.use(apiRateLimiter);

// Core app functionality access gate (dashboards, integrations, devices)
router.use(['/integrations', '/devices', '/yealink', '/home'], requireAppAccess);

// Home summary route
router.get('/home/summary', HomeController.summary);

// User routes
router.get('/user', UserController.getCurrentUser);
router.post('/user/switch-account', requireAppAccess, UserController.switchAccount);
router.get('/user/permissions', async (req, res, next) => {
  try {
    const { Permission } = await import('../core/models/Permission.js');
    const permissions = await Permission.getEffectivePermissions(req.user.id);
    res.json({ success: true, data: permissions });
  } catch (err) {
    next(err);
  }
});
router.patch('/user/preferences', requireAppAccess, UserController.updatePreferences);
router.patch('/user/profile', requireAppAccess, UserController.updateProfile);

// Account settings routes (account-centric, no user piggybacking)
router.get('/account/settings', AccountSettingsController.getSettings);
router.patch('/account/settings', AccountSettingsController.updateSettings);
router.get('/account/profile', AccountProfileController.getProfile);
router.patch('/account/profile', AccountProfileController.updateProfile);
router.get('/account/sites', AccountSitesController.listSites);
router.post('/account/sites', AccountSitesController.createSite);
router.patch('/account/sites/:siteId', AccountSitesController.updateSite);
router.delete('/account/sites/:siteId', AccountSitesController.deleteSite);
router.get('/account/members', AccountMembersController.listMembers);
router.post('/account/members', AccountMembersController.createMember);
router.patch('/account/members/:userId', AccountMembersController.updateMember);
router.delete('/account/members/:userId', AccountMembersController.deleteMember);
router.post('/account/transfer-ownership', AccountMembersController.transferOwnership);
router.post('/account/members/:userId/send-portal-invite', AccountMembersController.sendPortalInvite);
router.get('/account/users', AccountUsersController.listUsers);
router.get('/account/users/sites', AccountUsersController.listSites);
router.post('/account/users', AccountUsersController.createUser);
router.patch('/account/users/:userId', AccountUsersController.updateUser);
router.delete('/account/users/:userId', AccountUsersController.deleteUser);

// Asterisk routes (multi-tenant Asterisk integration)
router.use('/integrations/asterisk', asteriskRoutes);

// Devices (DB-only inventory + provisioning)
router.get('/devices', DevicesController.list);
router.post('/devices', DevicesController.create);
router.patch('/devices/:deviceId', DevicesController.update);
router.delete('/devices/:deviceId', DevicesController.remove);
router.get('/devices/:deviceId/download', DevicesController.download);

// Yealink provisioning (authenticated CRUD)
router.get('/yealink/provisions', YealinkProvisionController.list);
router.post('/yealink/provisions', YealinkProvisionController.upsert);
router.delete('/yealink/provisions/:extensionId', YealinkProvisionController.remove);
router.get('/yealink/provisions/:extensionId/download', YealinkProvisionController.download);
router.get('/yealink/provision-logs', YealinkProvisionController.listLogs);

// Global (instance-wide) provisioning settings — used by the Asterisk side
router.get('/yealink/global-provision-settings', GlobalSettingsController.getProvisionSettings);
router.patch('/yealink/global-provision-settings', GlobalSettingsController.saveProvisionSettings);

// OpenAI routes
router.post('/integrations/openai/test', OpenAIController.testConnection);

// Google Workspace email integration routes
router.get('/integrations/email', EmailIntegrationController.getStatus);
router.post('/integrations/email/connect', EmailIntegrationController.connect);
router.post('/integrations/email/test', EmailIntegrationController.sendTestEmail);
router.delete('/integrations/email', EmailIntegrationController.disconnect);

export default router;
