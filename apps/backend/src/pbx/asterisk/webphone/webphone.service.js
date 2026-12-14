import { config } from '../../../config/env.ts';
import { signWebphoneToken } from '../../../core/services/webphone-signaling.service.js';
import { AsteriskExtension } from '../extensions/extension.model.js';
import { applyTenantConfig } from '../apply.service.js';
import { logger } from '../../../utils/logger.ts';

// --------------------------------------------------------------------------------------
// Webphone (WebRTC softphone) for the native Asterisk stack.
//
// VitalPBX model: the browser phone is its OWN device (WSS transport) under the extension,
// separate from any desk device. "Enabling" the webphone idempotently ensures that
// dedicated "<base>-wp" device and re-applies the tenant config. The browser dialer reuses
// the shared SIP.js UI + WiseCall WSS signaling proxy (one app cert); the proxy routes an
// "asterisk" token to the tenant's Asterisk box /ws (on its WSS port). Media is DTLS-SRTP direct.
// --------------------------------------------------------------------------------------

/**
 * Read-only snapshot of the GLOBAL (platform-wide) webphone infrastructure for the Webphone
 * settings page. Secrets (TURN credentials, proxy HMAC key) are never returned — only whether
 * they are configured. All values come from backend env; there is no per-account config.
 */
export function getGlobalWebphoneConfig() {
  const iceServers = buildIceServers();
  return {
    wsPath: config.webphone.wsPath,
    signalingWssUrl: config.webphone.signalingWssUrl || '',
    stunUrls: iceServers.filter((s) => /^stuns?:/i.test(String(s.urls))).map((s) => s.urls),
    turnConfigured: Boolean(config.webphone.turnUrl),
    turnUrl: config.webphone.turnUrl || '',
    rtpStart: config.webphone.rtpStart,
    rtpEnd: config.webphone.rtpEnd,
    proxyPublicIp: config.webphone.proxyPublicIp || '',
  };
}

/** Build a safe RTCIceServer[] from config (STUN always present; optional TURN). */
function buildIceServers() {
  const isValidIceUrl = (u) => typeof u === 'string' && /^(stuns?|turns?):\S+$/i.test(u.trim());
  let stunList = (config.webphone.stunUrls || []).filter(isValidIceUrl);
  if (stunList.length === 0) stunList = ['stun:stun.l.google.com:19302'];
  const iceServers = stunList.map((urls) => ({ urls }));
  if (config.webphone.turnUrl && isValidIceUrl(config.webphone.turnUrl)) {
    iceServers.push({
      urls: config.webphone.turnUrl,
      username: config.webphone.turnUsername,
      credential: config.webphone.turnPassword,
    });
  }
  return iceServers;
}

/** Enable the webphone on an extension: ensure the "<base>-wp" device, then apply. */
export async function enableWebphone(tenant, extensionId) {
  const device = await AsteriskExtension.ensureWebphoneDevice(extensionId);
  if (!device) {
    const err = new Error('Extension not found');
    err.code = 'NOT_FOUND';
    throw err;
  }
  await applyTenantConfig(tenant.id);
  logger.info({ tenantId: tenant.id, extensionId, sipUsername: device.sipUsername }, 'Webphone enabled');
  return device;
}

/** Disable the webphone on an extension: remove the "<base>-wp" device, then apply. */
export async function disableWebphone(tenant, extensionId) {
  const removed = await AsteriskExtension.removeWebphoneDevice(extensionId);
  if (removed) await applyTenantConfig(tenant.id);
  logger.info({ tenantId: tenant.id, extensionId, removed }, 'Webphone disabled');
  return removed;
}

/**
 * Build dialer credentials for an extension's webphone device. If the device does not
 * exist yet it is created + applied on the fly (so "Launch" works with one click); if it
 * already exists this is cheap (no reload).
 */
export async function buildWebphoneCredentials(tenant, extensionId) {
  const ext = await AsteriskExtension.getById(extensionId);
  if (!ext || !ext.device) {
    const err = new Error('Extension not found');
    err.code = 'NOT_FOUND';
    throw err;
  }

  // Canonical base "<tag>-<ext>" + "-wp" (matches ensureWebphoneDevice); never nests off a
  // numbered device.
  const webphoneUsername = `${ext.tenantIdTag}-${ext.extension}${AsteriskExtension.WEBPHONE_SUFFIX}`;
  let device = await AsteriskExtension.getDeviceByUsername(tenant.id, webphoneUsername, { internal: true });
  if (!device) {
    device = await AsteriskExtension.ensureWebphoneDevice(extensionId);
    await applyTenantConfig(tenant.id);
  }

  const proxyToken = signWebphoneToken({
    target: 'asterisk',
    tenantId: tenant.id,
    serverId: tenant.serverId,
    sipUsername: device.sipUsername,
  });

  return {
    wssUrl: config.webphone.signalingWssUrl || '',
    wsPath: config.webphone.wsPath,
    sipUri: `sip:${device.sipUsername}@${tenant.domain}`,
    authUser: device.sipUsername,
    password: device.sipSecret,
    displayName: ext.displayName || `Extension ${ext.extension}`,
    deskExtension: ext.extension,
    iceServers: buildIceServers(),
    proxyToken,
  };
}
