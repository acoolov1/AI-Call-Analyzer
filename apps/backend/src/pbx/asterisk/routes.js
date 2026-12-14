import express from 'express';
import { AsteriskServersController } from './controllers/servers.controller.js';
import { AsteriskServerFirewallController } from './controllers/servers-firewall.controller.js';
import { AsteriskServerFail2banController } from './controllers/servers-fail2ban.controller.js';
import { AsteriskServerTrunkController } from './controllers/servers-trunks.controller.js';
import { AsteriskServerSectionStatusController } from './controllers/servers-section-status.controller.js';
import { AsteriskServerLogsController } from './controllers/servers-logs.controller.js';
import { AsteriskServerResourcesController } from './controllers/servers-resources.controller.js';
import { AsteriskServerSipSettingsController } from './controllers/servers-sip-settings.controller.js';
import { AsteriskTenantController } from './controllers/tenant.controller.js';
import { AsteriskExtensionController } from './controllers/extensions.controller.js';
import { AsteriskTrunkController } from './controllers/trunks.controller.js';
import { AsteriskOutboundRouteController } from './controllers/outbound-routes.controller.js';
import { AsteriskInboundRouteController } from './controllers/inbound-routes.controller.js';
import { AsteriskNumbersController } from './controllers/numbers.controller.js';
import { AsteriskCosController } from './controllers/cos.controller.js';
import { AsteriskRingGroupsController } from './controllers/ring-groups.controller.js';
import { requirePerm } from '../../utils/require-permission.ts';

const router = express.Router();

// --- Per-account tenant info (console account details and Create Account) ---
// Tenant creation/teardown is automatic with account create/delete; there is no manual
// connect/disconnect. These endpoints only expose status and server capacity.
router.get('/tenant', requirePerm('accounts.view'), AsteriskTenantController.getTenant);
router.get('/available-servers', requirePerm('accounts.edit'), AsteriskTenantController.availableServers);

// --- Per-account extensions (promoted top-level Extensions page) ---
// Permission enforcement lives in the controller (base extensions.view|edit|delete PLUS
// per-type extensions.users|departments|common_area|rooms|fax.<action>). The router is
// already behind authenticate, which also checks account access.
router.get('/extensions', AsteriskExtensionController.list);
router.get('/extensions/status', AsteriskExtensionController.status);
// Per-user webphone launcher (auth-only, resolved by assigned_user_id).
// MUST precede the ':id' routes so "webphone" isn't captured as an id.
router.get('/webphone/config', requirePerm('webphone_settings.view'), AsteriskExtensionController.webphoneConfig);
router.get('/webphone/me', AsteriskExtensionController.webphoneMe);
router.get('/webphone/my-credentials', AsteriskExtensionController.webphoneMyCredentials);
router.post('/extensions', AsteriskExtensionController.create);
router.patch('/extensions/:id', AsteriskExtensionController.update);
router.get('/extensions/:id/secret', AsteriskExtensionController.secret);
router.post('/extensions/:id/regenerate-secret', AsteriskExtensionController.regenerateSecret);
// Multi-device (VitalPBX model): additional SIP devices under one extension.
router.post('/extensions/:id/devices', AsteriskExtensionController.addDevice);
router.delete('/extensions/:id/devices/:deviceId', AsteriskExtensionController.removeDevice);
router.get('/extensions/:id/devices/:deviceId/secret', AsteriskExtensionController.deviceSecret);
router.post('/extensions/:id/devices/:deviceId/regenerate-secret', AsteriskExtensionController.regenerateDeviceSecret);
router.post('/extensions/:id/webphone/enable', AsteriskExtensionController.webphoneEnable);
router.post('/extensions/:id/webphone/disable', AsteriskExtensionController.webphoneDisable);
router.delete('/extensions/:id', AsteriskExtensionController.remove);

// --- Per-account trunks (external SIP provider lines, promoted Trunks page) ---
// Specific /trunks/system* paths are declared before the ':id' routes so they aren't
// captured as an id. Gated by trunks.view|edit (parity with the Trunks nav).
router.get('/trunks', requirePerm('trunks.view'), AsteriskTrunkController.list);
router.get('/trunks/status', requirePerm('trunks.view'), AsteriskTrunkController.status);
router.get('/trunks/system-available', requirePerm('trunks.view'), AsteriskTrunkController.availableSystem);
router.post('/trunks/system/:trunkId/access', requirePerm('trunks.edit'), AsteriskTrunkController.connectSystem);
router.delete('/trunks/system/:trunkId/access', requirePerm('trunks.edit'), AsteriskTrunkController.disconnectSystem);
router.post('/trunks', requirePerm('trunks.edit'), AsteriskTrunkController.create);
router.patch('/trunks/:id', requirePerm('trunks.edit'), AsteriskTrunkController.update);
router.get('/trunks/:id/secret', requirePerm('trunks.edit'), AsteriskTrunkController.secret);
router.delete('/trunks/:id', requirePerm('trunks.edit'), AsteriskTrunkController.remove);

// --- Per-account outbound routes (native Asterisk dial patterns -> ordered trunks) ---
router.get('/outbound-routes', requirePerm('outbound_routes.view'), AsteriskOutboundRouteController.list);
router.post('/outbound-routes', requirePerm('outbound_routes.edit'), AsteriskOutboundRouteController.create);
router.patch('/outbound-routes/:id', requirePerm('outbound_routes.edit'), AsteriskOutboundRouteController.update);
router.delete('/outbound-routes/:id', requirePerm('outbound_routes.delete'), AsteriskOutboundRouteController.remove);

// --- Per-account inbound routes (DID -> extension|hangup) ---
router.get('/inbound-routes', requirePerm('inbound_routes.view'), AsteriskInboundRouteController.list);
router.post('/inbound-routes', requirePerm('inbound_routes.edit'), AsteriskInboundRouteController.create);
router.patch('/inbound-routes/:id', requirePerm('inbound_routes.edit'), AsteriskInboundRouteController.update);
router.delete('/inbound-routes/:id', requirePerm('inbound_routes.delete'), AsteriskInboundRouteController.remove);

// --- Per-account numbers (E.164; inbound destination + outbound caller ID source) ---
router.get('/numbers', requirePerm('numbers.view'), AsteriskNumbersController.list);
router.post('/numbers', requirePerm('numbers.edit'), AsteriskNumbersController.create);
router.put('/numbers/:id', requirePerm('numbers.edit'), AsteriskNumbersController.update);
router.delete('/numbers/:id', requirePerm('numbers.delete'), AsteriskNumbersController.remove);

// --- Per-account ring groups (a number that rings several extensions) ---
router.get('/ring-groups', requirePerm('ring_groups.view'), AsteriskRingGroupsController.list);
router.post('/ring-groups', requirePerm('ring_groups.edit'), AsteriskRingGroupsController.create);
router.put('/ring-groups/:id', requirePerm('ring_groups.edit'), AsteriskRingGroupsController.update);
router.delete('/ring-groups/:id', requirePerm('ring_groups.delete'), AsteriskRingGroupsController.remove);

// --- Per-account classes of service (VitalPBX-style per-extension outbound permissions) ---
router.get('/class-of-service', requirePerm('class_of_service.view'), AsteriskCosController.list);
router.post('/class-of-service', requirePerm('class_of_service.edit'), AsteriskCosController.create);
router.patch('/class-of-service/:id', requirePerm('class_of_service.edit'), AsteriskCosController.update);
router.delete('/class-of-service/:id', requirePerm('class_of_service.delete'), AsteriskCosController.remove);

// --- Fleet management (Servers tab) ---
router.get('/servers', requirePerm('asterisk_servers.view'), AsteriskServersController.list);
router.post('/servers', requirePerm('asterisk_servers.edit'), AsteriskServersController.create);
router.get('/servers/:id', requirePerm('asterisk_servers.view'), AsteriskServersController.get);
router.patch('/servers/:id', requirePerm('asterisk_servers.edit'), AsteriskServersController.update);
router.delete('/servers/:id', requirePerm('asterisk_servers.delete'), AsteriskServersController.remove);
router.put('/servers/:id/signups', requirePerm('asterisk_servers.edit'), AsteriskServersController.setSignups);
router.get('/servers/:id/health', requirePerm('asterisk_servers.view'), AsteriskServersController.health);
router.post('/servers/:id/provision', requirePerm('asterisk_servers.edit'), AsteriskServersController.provision);
router.post('/servers/:id/tls/verify-dns', requirePerm('asterisk_servers.edit'), AsteriskServersController.verifyDns);
router.post('/servers/:id/tls/issue', requirePerm('asterisk_servers.edit'), AsteriskServersController.issueCert);

// --- Per-box firewall (ufw over SSH) ---
router.get('/servers/:id/section-status', requirePerm('asterisk_servers.view'), AsteriskServerSectionStatusController.get);
router.get('/servers/:id/firewall', requirePerm('asterisk_servers.view'), AsteriskServerFirewallController.getStatus);
router.get('/servers/:id/firewall/listening-ports', requirePerm('asterisk_servers.view'), AsteriskServerFirewallController.listeningPorts);
router.get('/servers/:id/resources', requirePerm('asterisk_servers.view'), AsteriskServerResourcesController.get);
router.get('/servers/:id/resources/processes', requirePerm('asterisk_servers.view'), AsteriskServerResourcesController.processes);
router.get('/servers/:id/logs', requirePerm('asterisk_servers.view'), AsteriskServerLogsController.list);
router.get('/servers/:id/logs/tail', requirePerm('asterisk_servers.view'), AsteriskServerLogsController.tail);
router.post('/servers/:id/logs/debug', requirePerm('asterisk_servers.edit'), AsteriskServerLogsController.setDebug);
router.put('/servers/:id/logs/rotation', requirePerm('asterisk_servers.edit'), AsteriskServerLogsController.setRotation);
router.put('/servers/:id/logs/alert', requirePerm('asterisk_servers.edit'), AsteriskServerLogsController.setAlert);
router.get('/servers/:id/sip-settings', requirePerm('asterisk_servers.view'), AsteriskServerSipSettingsController.get);
router.put('/servers/:id/sip-settings', requirePerm('asterisk_servers.edit'), AsteriskServerSipSettingsController.apply);
router.post('/servers/:id/firewall/whitelist', requirePerm('asterisk_servers.edit'), AsteriskServerFirewallController.whitelist);
router.post('/servers/:id/firewall/port', requirePerm('asterisk_servers.edit'), AsteriskServerFirewallController.port);

// --- Per-box fail2ban (fail2ban-client over SSH; live-only, writes to jail.d drop-in) ---
router.get('/servers/:id/fail2ban', requirePerm('asterisk_servers.view'), AsteriskServerFail2banController.getStatus);
router.post('/servers/:id/fail2ban/unban', requirePerm('asterisk_servers.edit'), AsteriskServerFail2banController.unban);
router.post('/servers/:id/fail2ban/whitelist', requirePerm('asterisk_servers.edit'), AsteriskServerFail2banController.whitelist);
router.post('/servers/:id/fail2ban/settings', requirePerm('asterisk_servers.edit'), AsteriskServerFail2banController.settings);

// --- Per-box system trunks (shared SIP provider lines for the whole box) ---
router.get('/servers/:id/trunks', requirePerm('asterisk_servers.view'), AsteriskServerTrunkController.list);
router.get('/servers/:id/trunks/status', requirePerm('asterisk_servers.view'), AsteriskServerTrunkController.status);
router.post('/servers/:id/trunks', requirePerm('asterisk_servers.edit'), AsteriskServerTrunkController.create);
router.patch('/servers/:id/trunks/:trunkId', requirePerm('asterisk_servers.edit'), AsteriskServerTrunkController.update);
router.get('/servers/:id/trunks/:trunkId/secret', requirePerm('asterisk_servers.edit'), AsteriskServerTrunkController.secret);
router.delete('/servers/:id/trunks/:trunkId', requirePerm('asterisk_servers.delete'), AsteriskServerTrunkController.remove);

export default router;
