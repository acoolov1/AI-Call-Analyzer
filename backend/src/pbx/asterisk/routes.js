import express from 'express';
import { AsteriskServersController } from './controllers/servers.controller.js';
import { AsteriskServerFirewallController } from './controllers/servers-firewall.controller.js';
import { AsteriskTenantController } from './controllers/tenant.controller.js';
import { AsteriskExtensionController } from './controllers/extensions.controller.js';
import { AsteriskTrunkController } from './controllers/trunks.controller.js';
import { requirePerm } from '../../utils/require-permission.js';

const router = express.Router();

// --- Per-account tenant connection (Asterisk Integration page) ---
router.get('/tenant', requirePerm('asterisk_integration.view'), AsteriskTenantController.getTenant);
router.get('/available-servers', requirePerm('asterisk_integration.view'), AsteriskTenantController.availableServers);
router.post('/connect', requirePerm('asterisk_integration.edit'), AsteriskTenantController.connect);
router.delete('/connect', requirePerm('asterisk_integration.edit'), AsteriskTenantController.disconnect);

// --- Per-account extensions (promoted top-level Extensions page) ---
// Permission enforcement lives in the controller (base extensions.view|edit|delete PLUS
// per-type extensions.users|departments|common_area|rooms.<action>), mirroring the FreePBX
// extension controller exactly. The router is already behind authenticate + requireAppAccess.
router.get('/extensions', AsteriskExtensionController.list);
router.get('/extensions/status', AsteriskExtensionController.status);
// Per-user webphone launcher (auth-only, resolved by assigned_user_id — parity with FreePBX
// /webphone/me). MUST precede the ':id' routes so "webphone" isn't captured as an id.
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
router.get('/extensions/:id/webphone/credentials', AsteriskExtensionController.webphoneCredentials);
router.delete('/extensions/:id', AsteriskExtensionController.remove);

// --- Per-account trunks (external SIP provider lines) ---
router.get('/trunks', requirePerm('asterisk_integration.view'), AsteriskTrunkController.list);
router.get('/trunks/status', requirePerm('asterisk_integration.view'), AsteriskTrunkController.status);
router.post('/trunks', requirePerm('asterisk_integration.edit'), AsteriskTrunkController.create);
router.patch('/trunks/:id', requirePerm('asterisk_integration.edit'), AsteriskTrunkController.update);
router.get('/trunks/:id/secret', requirePerm('asterisk_integration.edit'), AsteriskTrunkController.secret);
router.delete('/trunks/:id', requirePerm('asterisk_integration.edit'), AsteriskTrunkController.remove);

// --- Fleet management (Servers tab) ---
router.get('/servers', requirePerm('asterisk_servers.manage'), AsteriskServersController.list);
router.post('/servers', requirePerm('asterisk_servers.manage'), AsteriskServersController.create);
router.get('/servers/:id', requirePerm('asterisk_servers.manage'), AsteriskServersController.get);
router.patch('/servers/:id', requirePerm('asterisk_servers.manage'), AsteriskServersController.update);
router.delete('/servers/:id', requirePerm('asterisk_servers.manage'), AsteriskServersController.remove);
router.get('/servers/:id/health', requirePerm('asterisk_servers.manage'), AsteriskServersController.health);
router.post('/servers/:id/provision', requirePerm('asterisk_servers.manage'), AsteriskServersController.provision);
router.post('/servers/:id/tls/verify-dns', requirePerm('asterisk_servers.manage'), AsteriskServersController.verifyDns);
router.post('/servers/:id/tls/issue', requirePerm('asterisk_servers.manage'), AsteriskServersController.issueCert);

// --- Per-box firewall (ufw over SSH) ---
router.get('/servers/:id/firewall', requirePerm('asterisk_servers.manage'), AsteriskServerFirewallController.getStatus);
router.post('/servers/:id/firewall/whitelist', requirePerm('asterisk_servers.manage'), AsteriskServerFirewallController.whitelist);
router.post('/servers/:id/firewall/port', requirePerm('asterisk_servers.manage'), AsteriskServerFirewallController.port);

export default router;
