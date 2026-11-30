import express from 'express';
import { FreePbxController } from './controllers/freepbx.controller.js';
import { FreepbxRetentionController } from './controllers/freepbx-retention.controller.js';
import { FreePbxCdrController } from './controllers/freepbx-cdr.controller.js';
import { FreePbxVoicemailController } from './controllers/freepbx-voicemail.controller.js';
import { FreepbxVoicemailRetentionController } from './controllers/freepbx-voicemail-retention.controller.js';
import { FreepbxExtensionsController } from './controllers/freepbx-extensions.controller.js';
import { FreepbxNumbersController } from './controllers/freepbx-numbers.controller.js';
import { FreepbxTrunksController } from './controllers/freepbx-trunks.controller.js';
import { FreepbxInboundRoutesController } from './controllers/freepbx-inbound-routes.controller.js';
import { FreepbxOutboundRoutesController } from './controllers/freepbx-outbound-routes.controller.js';
import { FreepbxRecordingsController } from './controllers/freepbx-recordings.controller.js';
import { FreepbxRingGroupsController } from './controllers/freepbx-ring-groups.controller.js';
import { FreepbxAnnouncementsController } from './controllers/freepbx-announcements.controller.js';
import { FreepbxMohController } from './controllers/freepbx-moh.controller.js';
import { FreepbxIvrController } from './controllers/freepbx-ivr.controller.js';
import { FreepbxMonitorController } from './controllers/freepbx-monitor.controller.js';
import { FreepbxWebphoneController } from './controllers/freepbx-webphone.controller.js';
import { FreepbxWakeupController } from './controllers/freepbx-wakeup.controller.js';

const router = express.Router();

// FreePBX integration routes. Extracted verbatim from api.routes.js (Pass 2).
// Mounted at the API root via router.use(freepbxRoutes) so every URL is unchanged;
// the requireAppAccess gate in api.routes.js still applies by path prefix ('/integrations', '/cdr-interactions').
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

export default router;
