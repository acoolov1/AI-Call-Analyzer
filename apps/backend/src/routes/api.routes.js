import express from 'express';
import { UserController } from '../core/controllers/user.controller.js';
import { YealinkProvisionController } from '../core/controllers/yealink-provision.controller.js';
import { GlobalSettingsController } from '../core/controllers/global-settings.controller.js';
import { DevicesController } from '../core/controllers/devices.controller.js';
import { EmailIntegrationController } from '../core/controllers/email-integration.controller.js';
import { AccountSettingsController } from '../core/controllers/account-settings.controller.js';
import { AccountProfileController } from '../core/controllers/account-profile.controller.js';
import { AccountSitesController } from '../core/controllers/account-sites.controller.js';
import { AccountMembersController } from '../core/controllers/account-members.controller.js';
import { HomeController } from '../core/controllers/home.controller.js';
import asteriskRoutes from '../pbx/asterisk/routes.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { apiRateLimiter } from '../middleware/rate-limit.middleware.js';
import { computeEffectivePermissions } from '../utils/require-permission.ts';

const router = express.Router();

// Webhook routes (if any) carry their own verification and skip token auth. Everything else
// is authenticated, which also checks the person may work in the request's account.
router.use((req, res, next) => {
  if (req.path.startsWith('/webhooks/')) {
    return next();
  }
  authenticate(req, res, next);
});

router.use(apiRateLimiter);

// Home summary route
router.get('/home/summary', HomeController.summary);

// User routes
router.get('/user', UserController.getCurrentUser);
router.put('/user/default-account', UserController.setDefaultAccount);
router.get('/user/permissions', async (req, res, next) => {
  try {
    const permissions = await computeEffectivePermissions(req);
    res.json({ success: true, data: permissions });
  } catch (err) {
    next(err);
  }
});
router.patch('/user/preferences', UserController.updatePreferences);
router.patch('/user/profile', UserController.updateProfile);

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
router.get('/account/members/sites', AccountMembersController.listSites);
router.post('/account/members', AccountMembersController.createMember);
router.patch('/account/members/:userId', AccountMembersController.updateMember);
router.delete('/account/members/:userId', AccountMembersController.deleteMember);
router.post('/account/transfer-ownership', AccountMembersController.transferOwnership);
router.post('/account/members/:userId/send-portal-invite', AccountMembersController.sendPortalInvite);

// Asterisk routes (multi-tenant Asterisk integration)
router.use('/integrations/asterisk', asteriskRoutes);

// Devices (DB-only inventory + provisioning)
router.get('/devices', DevicesController.list);
router.post('/devices', DevicesController.create);
router.patch('/devices/:deviceId', DevicesController.update);
router.delete('/devices/:deviceId', DevicesController.remove);
router.get('/devices/:deviceId/download', DevicesController.download);

// Yealink provisioning logs
router.get('/yealink/provision-logs', YealinkProvisionController.listLogs);

// Global (instance-wide) provisioning settings — used by the Asterisk side
router.get('/yealink/global-provision-settings', GlobalSettingsController.getProvisionSettings);
router.patch('/yealink/global-provision-settings', GlobalSettingsController.saveProvisionSettings);
router.get('/yealink/phone-transports', GlobalSettingsController.getPhoneTransports);

// Google Workspace email integration routes
router.get('/integrations/email', EmailIntegrationController.getStatus);
router.post('/integrations/email/connect', EmailIntegrationController.connect);
router.post('/integrations/email/test', EmailIntegrationController.sendTestEmail);
router.delete('/integrations/email', EmailIntegrationController.disconnect);

export default router;
