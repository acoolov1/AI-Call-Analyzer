import express from 'express';
import { InteractionsController } from '../controllers/interactions.controller.js';
import { StatsController } from '../controllers/stats.controller.js';
import { UserController } from '../controllers/user.controller.js';
import { FreePbxController } from '../pbx/freepbx/controllers/freepbx.controller.js';
import { FreepbxRetentionController } from '../pbx/freepbx/controllers/freepbx-retention.controller.js';
import { FreePbxCdrController } from '../pbx/freepbx/controllers/freepbx-cdr.controller.js';
import { FreePbxVoicemailController } from '../pbx/freepbx/controllers/freepbx-voicemail.controller.js';
import { FreepbxVoicemailRetentionController } from '../pbx/freepbx/controllers/freepbx-voicemail-retention.controller.js';
import { FreepbxExtensionsController } from '../pbx/freepbx/controllers/freepbx-extensions.controller.js';
import { FreepbxNumbersController } from '../pbx/freepbx/controllers/freepbx-numbers.controller.js';
import { FreepbxTrunksController } from '../pbx/freepbx/controllers/freepbx-trunks.controller.js';
import { FreepbxInboundRoutesController } from '../pbx/freepbx/controllers/freepbx-inbound-routes.controller.js';
import { FreepbxOutboundRoutesController } from '../pbx/freepbx/controllers/freepbx-outbound-routes.controller.js';
import { FreepbxRecordingsController } from '../pbx/freepbx/controllers/freepbx-recordings.controller.js';
import { FreepbxRingGroupsController } from '../pbx/freepbx/controllers/freepbx-ring-groups.controller.js';
import { FreepbxAnnouncementsController } from '../pbx/freepbx/controllers/freepbx-announcements.controller.js';
import { FreepbxMohController } from '../pbx/freepbx/controllers/freepbx-moh.controller.js';
import { FreepbxIvrController } from '../pbx/freepbx/controllers/freepbx-ivr.controller.js';
import { FreepbxMonitorController } from '../pbx/freepbx/controllers/freepbx-monitor.controller.js';
import { FreepbxWebphoneController } from '../pbx/freepbx/controllers/freepbx-webphone.controller.js';
import { FreepbxWakeupController } from '../pbx/freepbx/controllers/freepbx-wakeup.controller.js';
import { YealinkProvisionController } from '../controllers/yealink-provision.controller.js';
import { DevicesController } from '../controllers/devices.controller.js';
import { OpenAIController } from '../controllers/openai.controller.js';
import { OpenAIUsageController } from '../controllers/openai-usage.controller.js';
import { EmailIntegrationController } from '../controllers/email-integration.controller.js';
import { BillingController } from '../controllers/billing.controller.js';
import { AccountSettingsController } from '../controllers/account-settings.controller.js';
import { AccountProfileController } from '../controllers/account-profile.controller.js';
import { AccountSitesController } from '../controllers/account-sites.controller.js';
import { AccountMembersController } from '../controllers/account-members.controller.js';
import { AccountUsersController } from '../controllers/account-users.controller.js';
import { HomeController } from '../controllers/home.controller.js';
import asteriskRoutes from '../pbx/asterisk/routes.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { requireAppAccess } from '../middleware/app-access.middleware.js';
import { apiRateLimiter } from '../middleware/rate-limit.middleware.js';
import { getPool } from '../config/database.js';
import { NotFoundError } from '../utils/errors.js';
import { parseWavDurationSeconds } from '../utils/wav-duration.js';

const router = express.Router();

// Skip authentication for webhook routes (they use Twilio signature verification)
router.use((req, res, next) => {
  // If this is a webhook route, skip authentication
  if (req.path.startsWith('/webhooks/')) {
    return next();
  }
  // Otherwise, require authentication
  authenticate(req, res, next);
});

router.use(apiRateLimiter);

// Core app functionality access gate (calls, dashboards, integrations, audio)
router.use(['/interactions', '/stats', '/integrations', '/cdr-interactions', '/audio', '/billing', '/devices', '/yealink', '/home'], requireAppAccess);

// Interactions routes
router.get('/interactions', InteractionsController.listCalls);
router.get('/interactions/:id', InteractionsController.getCall);
router.delete('/interactions/:id', InteractionsController.deleteCall);
router.delete('/interactions/bulk/delete', InteractionsController.bulkDeleteCalls);
router.post('/interactions/:id/retry', InteractionsController.retryCall);

// Stats route
router.get('/stats', StatsController.getStats);

// Home summary route
router.get('/home/summary', HomeController.summary);

// User routes
router.get('/user', UserController.getCurrentUser);
router.post('/user/switch-account', requireAppAccess, UserController.switchAccount);
router.get('/user/permissions', async (req, res, next) => {
  try {
    const { Permission } = await import('../models/Permission.js');
    const permissions = await Permission.getEffectivePermissions(req.user.id);
    res.json({ success: true, data: permissions });
  } catch (err) {
    next(err);
  }
});
router.get('/user/freepbx/ssh-password', UserController.getFreepbxSshPassword);
router.get('/user/freepbx/mysql-password', UserController.getFreepbxMysqlPassword);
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

// Asterisk routes (multi-tenant Asterisk integration — independent of FreePBX)
router.use('/integrations/asterisk', asteriskRoutes);

// FreePBX routes
router.get('/integrations/freepbx/status', FreePbxController.status);
router.post('/integrations/freepbx/test', FreePbxController.testConnection);
router.get('/integrations/freepbx/ssh-status', FreePbxController.sshStatus);
router.get('/integrations/freepbx/pbx-timezone', FreePbxController.getPbxTimezone);
router.post('/integrations/freepbx/set-pbx-timezone', FreePbxController.setPbxTimezone);
router.get('/integrations/freepbx/cdr-timezone', FreePbxController.getCdrTimezone);
router.post('/integrations/freepbx/test-ssh', FreePbxController.testSshConnection);
router.get('/integrations/freepbx/recordings-stats', FreePbxController.recordingsStats);
router.post('/integrations/freepbx/sync', FreePbxController.syncNow);
router.post('/integrations/freepbx/setup-graphql', FreePbxController.setupGraphql);
router.post('/integrations/freepbx/setup-mysql-cdr', FreePbxController.setupMysqlCdr);
router.get('/integrations/freepbx/list-graphql-apps', FreePbxController.listGraphqlApps);
router.get('/integrations/freepbx/list-mysql-users', FreePbxController.listMysqlUsers);
router.delete('/integrations/freepbx/delete-graphql-app', FreePbxController.deleteGraphqlApp);
router.post('/integrations/freepbx/connect-graphql-app', FreePbxController.connectGraphqlApp);
router.delete('/integrations/freepbx/delete-mysql-user', FreePbxController.deleteMysqlUser);
router.post('/integrations/freepbx/connect-mysql-user', FreePbxController.connectMysqlUser);
router.get('/integrations/freepbx/list-certificates', FreePbxController.listCertificates);
router.get('/integrations/freepbx/list-pbx-ports', FreePbxController.listPbxPorts);
router.post('/integrations/freepbx/generate-certificate', FreePbxController.generateCertificate);
router.delete('/integrations/freepbx/delete-certificate', FreePbxController.deleteCertificate);
router.post('/integrations/freepbx/set-default-certificate', FreePbxController.setDefaultCertificate);
// Recording retention: run the daily deletion pass on demand
router.post('/integrations/freepbx/retention/run-now', FreepbxRetentionController.runNow);
// FreePBX Extensions: utility routes (status)
router.post('/integrations/freepbx/extensions/refresh', FreepbxExtensionsController.refreshExtensions);
router.get('/integrations/freepbx/extensions/status', FreepbxExtensionsController.getExtensionStatuses);

// FreePBX Extensions: CRUD management (GraphQL + SSH status)
router.get('/integrations/freepbx/extensions/overview', FreepbxExtensionsController.getOverview);
router.get('/integrations/freepbx/extensions/list', FreepbxExtensionsController.listExtensions);
router.post('/integrations/freepbx/extensions/create', FreepbxExtensionsController.createExtension);
router.post('/integrations/freepbx/extensions/bulk-delete', FreepbxExtensionsController.bulkDeleteExtensions);
router.post('/integrations/freepbx/extensions/bulk-type', FreepbxExtensionsController.bulkUpdateType);
router.get('/integrations/freepbx/extensions/:extensionId/voicemail-pin', FreepbxExtensionsController.getVoicemailPin);
router.get('/integrations/freepbx/extensions/:extensionId', FreepbxExtensionsController.getExtension);
router.patch('/integrations/freepbx/extensions/:extensionId', FreepbxExtensionsController.updateExtension);
router.delete('/integrations/freepbx/extensions/:extensionId', FreepbxExtensionsController.deleteExtension);
router.put('/integrations/freepbx/extensions/:extensionId/devices', FreepbxExtensionsController.replaceExtensionDevices);
router.post('/integrations/freepbx/extensions/:extensionId/assign', FreepbxExtensionsController.assignUser);
router.delete('/integrations/freepbx/extensions/:extensionId/assign/:assignUserId', FreepbxExtensionsController.unassignUser);
router.get('/integrations/freepbx/extensions/:extensionId/users', FreepbxExtensionsController.listExtensionUsers);

// FreePBX Numbers (local DB with optional FreePBX route sync)
router.get('/integrations/freepbx/numbers', FreepbxNumbersController.list);
router.post('/integrations/freepbx/numbers', FreepbxNumbersController.create);
router.put('/integrations/freepbx/numbers/:id', FreepbxNumbersController.update);
router.delete('/integrations/freepbx/numbers/:id', FreepbxNumbersController.remove);

// FreePBX Trunks (live SSH, no local DB)
router.get('/integrations/freepbx/trunks', FreepbxTrunksController.list);
router.post('/integrations/freepbx/trunks/:trunkId/enable', FreepbxTrunksController.enable);
router.post('/integrations/freepbx/trunks/:trunkId/disable', FreepbxTrunksController.disable);

// FreePBX Inbound Routes (live GraphQL, no local DB)
router.get('/integrations/freepbx/inbound-routes', FreepbxInboundRoutesController.list);
router.post('/integrations/freepbx/inbound-routes', FreepbxInboundRoutesController.create);
router.put('/integrations/freepbx/inbound-routes/:routeId', FreepbxInboundRoutesController.update);
router.delete('/integrations/freepbx/inbound-routes/:routeId', FreepbxInboundRoutesController.remove);

// FreePBX Outbound Routes (live SSH + PHP API, no local DB)
router.get('/integrations/freepbx/outbound-routes', FreepbxOutboundRoutesController.list);
router.get('/integrations/freepbx/outbound-routes/:routeId', FreepbxOutboundRoutesController.get);
router.post('/integrations/freepbx/outbound-routes', FreepbxOutboundRoutesController.create);
router.put('/integrations/freepbx/outbound-routes/:routeId', FreepbxOutboundRoutesController.update);
router.delete('/integrations/freepbx/outbound-routes/:routeId', FreepbxOutboundRoutesController.remove);

// FreePBX System Recordings (SSH/PHP list + GraphQL mutations)
router.get('/integrations/freepbx/recordings', FreepbxRecordingsController.list);
router.post('/integrations/freepbx/recordings', FreepbxRecordingsController.createMiddleware, FreepbxRecordingsController.create);
router.put('/integrations/freepbx/recordings/:recordingId', FreepbxRecordingsController.update);
router.delete('/integrations/freepbx/recordings/:recordingId', FreepbxRecordingsController.remove);
router.get('/integrations/freepbx/recordings/:recordingId/audio', FreepbxRecordingsController.audio);
router.post('/integrations/freepbx/recordings/:recordingId/audio', FreepbxRecordingsController.uploadMiddleware, FreepbxRecordingsController.uploadAudio);
router.delete('/integrations/freepbx/recordings/:recordingId/audio', FreepbxRecordingsController.deleteAudio);

// FreePBX Ring Groups (live GraphQL)
router.get('/integrations/freepbx/ring-groups', FreepbxRingGroupsController.list);
router.post('/integrations/freepbx/ring-groups', FreepbxRingGroupsController.create);
router.put('/integrations/freepbx/ring-groups/:groupNumber', FreepbxRingGroupsController.update);
router.delete('/integrations/freepbx/ring-groups/:groupNumber', FreepbxRingGroupsController.remove);

// FreePBX Announcements (live GraphQL)
router.get('/integrations/freepbx/announcements', FreepbxAnnouncementsController.list);
router.post('/integrations/freepbx/announcements', FreepbxAnnouncementsController.create);
router.put('/integrations/freepbx/announcements/:announcementId', FreepbxAnnouncementsController.update);
router.delete('/integrations/freepbx/announcements/:announcementId', FreepbxAnnouncementsController.remove);

// FreePBX Music on Hold (SSH/PHP CRUD)
router.get('/integrations/freepbx/moh', FreepbxMohController.list);
router.post('/integrations/freepbx/moh', FreepbxMohController.createMiddleware, FreepbxMohController.create);
router.put('/integrations/freepbx/moh/:categoryId', FreepbxMohController.update);
router.delete('/integrations/freepbx/moh/:categoryId', FreepbxMohController.remove);
router.get('/integrations/freepbx/moh/:categoryId/audio', FreepbxMohController.audio);
router.post('/integrations/freepbx/moh/:categoryId/audio', FreepbxMohController.uploadMiddleware, FreepbxMohController.uploadAudio);
router.delete('/integrations/freepbx/moh/:categoryId/audio', FreepbxMohController.deleteAudio);

// FreePBX IVR (SSH/PHP CRUD)
router.get('/integrations/freepbx/ivr', FreepbxIvrController.list);
router.get('/integrations/freepbx/ivr/:ivrId', FreepbxIvrController.get);
router.post('/integrations/freepbx/ivr', FreepbxIvrController.create);
router.put('/integrations/freepbx/ivr/:ivrId', FreepbxIvrController.update);
router.delete('/integrations/freepbx/ivr/:ivrId', FreepbxIvrController.remove);

// FreePBX Wakeup Calls (SSH/PHP CRUD)
router.get('/integrations/freepbx/wakeup-calls', FreepbxWakeupController.list);
router.post('/integrations/freepbx/wakeup-calls', FreepbxWakeupController.create);
router.put('/integrations/freepbx/wakeup-calls/settings', FreepbxWakeupController.updateSettings);
router.delete('/integrations/freepbx/wakeup-calls/:callId', FreepbxWakeupController.remove);

// FreePBX PBX Call History (SSH/MySQL CDR)
router.get('/integrations/freepbx/pbx-call-history', FreePbxCdrController.getPbxCallHistory);
router.get('/integrations/freepbx/pbx-call-history/recording', FreePbxCdrController.getPbxCallRecording);

// FreePBX PBX Monitor (SSH-based system and firewall metrics)
router.get('/integrations/freepbx/pbx-system', FreepbxMonitorController.getSystemInfo);
router.get('/integrations/freepbx/pbx-firewall', FreepbxMonitorController.getFirewallInfo);
router.get('/integrations/freepbx/pbx-firewall/networks', FreepbxMonitorController.listNetworks);
router.post('/integrations/freepbx/pbx-firewall/networks', FreepbxMonitorController.addNetwork);
router.put('/integrations/freepbx/pbx-firewall/networks', FreepbxMonitorController.updateNetwork);
router.delete('/integrations/freepbx/pbx-firewall/networks', FreepbxMonitorController.removeNetwork);
router.get('/integrations/freepbx/pbx-firewall/intrusion-detection', FreepbxMonitorController.getIntrusionDetection);
router.put('/integrations/freepbx/pbx-firewall/intrusion-detection', FreepbxMonitorController.updateIntrusionDetection);
router.post('/integrations/freepbx/pbx-firewall/intrusion-detection/stop', FreepbxMonitorController.stopFail2ban);
router.post('/integrations/freepbx/pbx-firewall/intrusion-detection/restart', FreepbxMonitorController.restartFail2ban);
router.post('/integrations/freepbx/pbx-firewall/intrusion-detection/unban', FreepbxMonitorController.unbanIp);
router.get('/integrations/freepbx/pbx-firewall/services', FreepbxMonitorController.listFirewallServices);
router.put('/integrations/freepbx/pbx-firewall/services', FreepbxMonitorController.updateFirewallServices);

// FreePBX Webphone (WebRTC softphone): provision, diagnostics, dialer credentials
router.post('/integrations/freepbx/webphone/provision', FreepbxWebphoneController.provision);
router.post('/integrations/freepbx/webphone/deprovision', FreepbxWebphoneController.deprovision);
router.get('/integrations/freepbx/webphone/diagnose', FreepbxWebphoneController.diagnose);
router.get('/integrations/freepbx/webphone/credentials', FreepbxWebphoneController.credentials);
router.post('/integrations/freepbx/webphone/pair', FreepbxWebphoneController.pair);
router.post('/integrations/freepbx/webphone/unpair', FreepbxWebphoneController.unpair);
// User-scoped (auth-only): the current user's own webphone (per-extension WebRTC endpoint)
router.get('/integrations/freepbx/webphone/me', FreepbxWebphoneController.me);
router.get('/integrations/freepbx/webphone/my-credentials', FreepbxWebphoneController.myCredentials);
router.get('/integrations/freepbx/webphone/directory', FreepbxWebphoneController.directory);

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

// FreePBX Voicemail routes (superadmin-only for now)
router.get('/integrations/freepbx/voicemail/mailboxes', FreePbxVoicemailController.mailboxes);
router.get('/integrations/freepbx/voicemail/mailboxes-db', FreePbxVoicemailController.mailboxesDb);
router.post('/integrations/freepbx/voicemail/sync', FreePbxVoicemailController.syncNow);
router.get('/integrations/freepbx/voicemail/messages-db', FreePbxVoicemailController.messagesDb);
router.get('/integrations/freepbx/voicemail/audio/:id', FreePbxVoicemailController.audio);
router.patch('/integrations/freepbx/voicemail/messages/:id', FreePbxVoicemailController.markAsListened);
router.delete('/integrations/freepbx/voicemail/messages/:id', FreePbxVoicemailController.deleteMessage);
router.delete('/integrations/freepbx/voicemail/mailboxes/:mailbox', FreePbxVoicemailController.deleteMailbox);
router.post('/integrations/freepbx/voicemail/clear-last-error', FreePbxVoicemailController.clearLastError);
router.get('/integrations/freepbx/voicemail/recipient-users', FreePbxVoicemailController.listRecipientUsers);
router.post('/integrations/freepbx/voicemail/auto-delete/run-now', FreepbxVoicemailRetentionController.runNow);

// FreePBX CDR routes
router.get('/integrations/freepbx/cdr/status', FreePbxCdrController.getStatus);
router.post('/integrations/freepbx/cdr/test', FreePbxCdrController.testConnection);
router.post('/integrations/freepbx/cdr/sync', FreePbxCdrController.syncNow);
router.get('/cdr-interactions', FreePbxCdrController.getCdrCalls);
router.get('/cdr-interactions/ids', FreePbxCdrController.getCdrCallIds);

// OpenAI routes
router.post('/integrations/openai/test', OpenAIController.testConnection);
router.get('/integrations/openai/usage-summary', OpenAIUsageController.usageSummary);
router.get('/integrations/openai/usage-history', OpenAIUsageController.usageHistory);

// Google Workspace email integration routes
router.get('/integrations/email', EmailIntegrationController.getStatus);
router.post('/integrations/email/connect', EmailIntegrationController.connect);
router.post('/integrations/email/test', EmailIntegrationController.sendTestEmail);
router.delete('/integrations/email', EmailIntegrationController.disconnect);

// Billing routes (user-scoped)
router.get('/billing/audio-daily', BillingController.audioDaily);
router.get('/billing/monthly-history', BillingController.monthlyHistory);

// Audio route (for serving recordings)
router.get('/audio/:id/meta', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { Interaction } = await import('../models/Interaction.js');
    const { CALL_SOURCE } = await import('../utils/constants.js');
    const fs = await import('fs');
    const path = await import('path');

    // First, try to find the call for the current user
    let call = await Interaction.findById(id, req.user.id).catch(() => null);

    // If not found and user is super admin, try to find the call regardless of owner
    if (!call && req.user.role === 'super_admin') {
      const pool = getPool();
      const result = await pool.query('SELECT * FROM interactions WHERE id = $1', [id]);
      if (result.rows.length > 0) {
        call = Interaction.mapRowToInteraction(result.rows[0]);
      }
    }

    if (!call) {
      throw new NotFoundError('Call not found');
    }

    // If we already have a stored duration, return it immediately (lightest path).
    const storedDuration = Number(call.duration || 0);
    if (Number.isFinite(storedDuration) && storedDuration > 0) {
      return res.json({ durationSeconds: storedDuration });
    }

    const readHeaderBytes = async ({ readStreamFactory, maxBytes }) =>
      new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        const stream = readStreamFactory();

        const cleanup = () => {
          try {
            stream.destroy();
          } catch {}
        };

        stream.on('data', (chunk) => {
          const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          chunks.push(b);
          total += b.length;
          if (total >= maxBytes) {
            cleanup();
            resolve(Buffer.concat(chunks, Math.min(total, maxBytes)));
          }
        });
        stream.on('end', () => resolve(Buffer.concat(chunks)));
        stream.on('error', (err) => {
          cleanup();
          reject(err);
        });
      });

    // Local redacted file path (Twilio redaction)
    if (call.recordingPath) {
      const redactedDir = path.join(process.cwd(), 'redacted-audio');
      const resolved = path.resolve(call.recordingPath);
      const resolvedDir = path.resolve(redactedDir);
      if (resolved.startsWith(resolvedDir) && fs.existsSync(resolved)) {
        const header = await readHeaderBytes({
          maxBytes: 16 * 1024,
          readStreamFactory: () => fs.createReadStream(resolved, { start: 0, end: 16 * 1024 - 1 }),
        });
        const durationSeconds = parseWavDurationSeconds(header);
        return res.json({ durationSeconds });
      }
    }

    // FreePBX WAV: range-read first bytes over SFTP.
    if (call.source === CALL_SOURCE.FREEPBX || call.source === CALL_SOURCE.FREEPBX_CDR) {
      const { AccountSettings } = await import('../models/AccountSettings.js');
      const { FreePbxSshService } = await import('../pbx/freepbx/services/freepbx-ssh.service.js');
      const { default: SftpClient } = await import('ssh2-sftp-client');

      const freepbxSettings = await AccountSettings.getFreepbxSettings(call.accountId);
      const recordingRef = call.recordingPath || call.recordingUrl;
      const remotePath = FreePbxSshService.resolveRemotePath(recordingRef, freepbxSettings);
      const sshConfig = FreePbxSshService.getSshConfig(freepbxSettings);

      const sftp = new SftpClient(`audio-meta-${id}`);
      await sftp.connect({
        ...sshConfig,
        privateKey: sshConfig.privateKey,
      });

      try {
        const header = await readHeaderBytes({
          maxBytes: 16 * 1024,
          readStreamFactory: () => sftp.createReadStream(remotePath, { start: 0, end: 16 * 1024 - 1 }),
        });
        const durationSeconds = parseWavDurationSeconds(header);
        await sftp.end().catch(() => {});
        return res.json({ durationSeconds });
      } catch (err) {
        await sftp.end().catch(() => {});
        throw err;
      }
    }

    return res.json({ durationSeconds: null });
  } catch (error) {
    next(error);
  }
});

router.get('/audio/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { Interaction } = await import('../models/Interaction.js');
    const { TwilioService } = await import('../services/twilio.service.js');
    const { CALL_SOURCE } = await import('../utils/constants.js');
    const fs = await import('fs');
    const path = await import('path');

    const rangeHeader = req.headers.range;

    const parseRange = (rangeValue, totalSize) => {
      if (!rangeValue) return null;
      const m = String(rangeValue).match(/^bytes=(\d*)-(\d*)$/);
      if (!m) return { invalid: true };
      const startRaw = m[1];
      const endRaw = m[2];

      // Suffix range: bytes=-500
      if (!startRaw && endRaw) {
        const suffixLen = Number.parseInt(endRaw, 10);
        if (!Number.isFinite(suffixLen) || suffixLen <= 0) return { invalid: true };
        const start = Math.max(totalSize - suffixLen, 0);
        const end = totalSize - 1;
        return { start, end };
      }

      const start = startRaw ? Number.parseInt(startRaw, 10) : 0;
      const end = endRaw ? Number.parseInt(endRaw, 10) : totalSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < 0) return { invalid: true };
      if (start >= totalSize || start > end) return { invalid: true };
      return { start, end: Math.min(end, totalSize - 1) };
    };

    const sendStream = ({ totalSize, filename, streamFactory }) => {
      const parsed = parseRange(rangeHeader, totalSize);
      if (parsed?.invalid) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        return res.status(416).end();
      }

      const hasRange = Boolean(parsed);
      const start = parsed?.start ?? 0;
      const end = parsed?.end ?? (totalSize - 1);
      const chunkSize = end - start + 1;

      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.setHeader('Accept-Ranges', 'bytes');

      if (hasRange) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(chunkSize));
      } else {
        res.status(200);
        res.setHeader('Content-Length', String(totalSize));
      }

      const stream = streamFactory({ start, end, hasRange });

      // Ensure we clean up on client abort.
      res.on('close', () => {
        try {
          stream.destroy();
        } catch {}
      });

      stream.on('error', (err) => {
        try {
          stream.destroy();
        } catch {}
        if (!res.headersSent) {
          return next(err);
        }
      });

      stream.pipe(res);
    };

    // First, try to find the call for the current user
    let call = await Interaction.findById(id, req.user.id).catch(() => null);

    // If not found and user is super admin, try to find the call regardless of owner
    if (!call && req.user.role === 'super_admin') {
      const pool = getPool();
      const result = await pool.query('SELECT * FROM interactions WHERE id = $1', [id]);
      if (result.rows.length > 0) {
        call = Interaction.mapRowToInteraction(result.rows[0]);
      }
    }

    if (!call) {
      throw new NotFoundError('Call not found');
    }

    if (!call.recordingUrl && !call.recordingPath) {
      return res.status(404).json({ error: 'Recording not found' });
    }

    // If we have a local redacted audio file path (used for Twilio redaction), serve it first.
    // Safety: only serve files from the backend's redacted-audio directory.
    if (call.recordingPath) {
      const redactedDir = path.join(process.cwd(), 'redacted-audio');
      const resolved = path.resolve(call.recordingPath);
      const resolvedDir = path.resolve(redactedDir);
      if (resolved.startsWith(resolvedDir) && fs.existsSync(resolved)) {
        const stat = await fs.promises.stat(resolved);
        return sendStream({
          totalSize: stat.size,
          filename: `recording-${id}-redacted.wav`,
          streamFactory: ({ start, end, hasRange }) =>
            fs.createReadStream(resolved, hasRange ? { start, end } : undefined),
        });
      }
    }

    // FreePBX recordings: stream over SFTP with HTTP Range support.
    if (call.source === CALL_SOURCE.FREEPBX || call.source === CALL_SOURCE.FREEPBX_CDR) {
      const { AccountSettings } = await import('../models/AccountSettings.js');
      const { FreePbxSshService } = await import('../pbx/freepbx/services/freepbx-ssh.service.js');
      const { default: SftpClient } = await import('ssh2-sftp-client');

      const freepbxSettings = await AccountSettings.getFreepbxSettings(call.accountId);
      const recordingRef = call.recordingPath || call.recordingUrl;
      const remotePath = FreePbxSshService.resolveRemotePath(recordingRef, freepbxSettings);
      const sshConfig = FreePbxSshService.getSshConfig(freepbxSettings);

      const sftp = new SftpClient(`audio-${id}`);
      await sftp.connect({
        ...sshConfig,
        privateKey: sshConfig.privateKey,
      });

      try {
        const stat = await sftp.stat(remotePath);
        const totalSize = Number(stat?.size || 0);
        if (!totalSize) {
          await sftp.end().catch(() => {});
          return res.status(404).json({ error: 'Recording not found' });
        }

        return sendStream({
          totalSize,
          filename: `recording-${id}.wav`,
          streamFactory: ({ start, end, hasRange }) => {
            const stream = sftp.createReadStream(remotePath, hasRange ? { start, end } : undefined);
            const cleanup = async () => {
              try {
                await sftp.end();
              } catch {}
            };
            stream.on('close', cleanup);
            stream.on('end', cleanup);
            stream.on('error', cleanup);
            return stream;
          },
        });
      } catch (err) {
        await sftp.end().catch(() => {});
        throw err;
      }
    }

    // Fallback: Twilio (buffered)
    const audioBuffer = await TwilioService.downloadRecording(call.recordingUrl);
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Disposition', `inline; filename="recording-${id}.wav"`);
    return res.send(audioBuffer);
  } catch (error) {
    console.error('❌ Audio download error:', error.message);
    console.error('Stack:', error.stack);
    next(error);
  }
});

export default router;

