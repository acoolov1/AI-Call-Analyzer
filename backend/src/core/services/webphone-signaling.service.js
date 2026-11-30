import crypto from 'node:crypto';
import { URL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { config } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { AccountSettings } from '../models/AccountSettings.js';

// --------------------------------------------------------------------------------------
// Central WiseCall webphone signaling proxy.
//
// Browsers can only speak SIP over a WebSocket (wss) in a secure context. Rather than
// exposing every customer PBX with its own public cert, the browser dialer connects to a
// single WiseCall-owned wss endpoint (terminated by the app's reverse proxy using the app
// cert). This module authenticates that connection with a short-lived HMAC token, resolves
// the caller's account -> PBX, and pipes raw SIP-over-WebSocket frames to the PBX's
// Asterisk /ws endpoint. RTP media is negotiated in-band (SDP/ICE) and flows DIRECTLY
// between the browser and the PBX via DTLS-SRTP, so it never touches this proxy.
// --------------------------------------------------------------------------------------

const TOKEN_TTL_MS = 10 * 60 * 1000; // tokens are short-lived; the dialer refreshes as needed

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function hmac(payloadB64) {
  return crypto.createHmac('sha256', config.webphone.proxySecret).update(payloadB64).digest('base64url');
}

/**
 * Sign a short-lived proxy token binding a websocket connection to one PBX endpoint.
 *
 * Two targets are supported:
 *   - freepbx (default): { accountId, extension } -> resolves the account's dedicated PBX.
 *   - asterisk: { tenantId, serverId, sipUsername } -> resolves the tenant's Asterisk box.
 */
export function signWebphoneToken({
  target = 'freepbx',
  accountId = null,
  extension = null,
  tenantId = null,
  serverId = null,
  sipUsername = null,
}) {
  const payload = { target, exp: Date.now() + TOKEN_TTL_MS };
  if (accountId != null) payload.accountId = String(accountId);
  if (extension != null) payload.ext = String(extension);
  if (tenantId != null) payload.tenantId = String(tenantId);
  if (serverId != null) payload.serverId = String(serverId);
  if (sipUsername != null) payload.sipUsername = String(sipUsername);
  const payloadB64 = b64url(JSON.stringify(payload));
  return `${payloadB64}.${hmac(payloadB64)}`;
}

/**
 * Verify a proxy token. Returns the decoded payload or null when invalid/expired.
 */
export function verifyWebphoneToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payloadB64, sig] = token.split('.');
  if (!payloadB64 || !sig) return null;
  const expected = hmac(payloadB64);
  // Constant-time compare.
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload?.exp || Date.now() > Number(payload.exp)) return null;
  return payload;
}

/**
 * Resolve the upstream Asterisk /ws URL for an "asterisk" target token by looking up the
 * tenant's server in the native Asterisk DB. Dynamically imported so the FreePBX signaling
 * path never pulls in the Asterisk DB pool.
 */
async function resolveAsteriskUpstream(payload) {
  const { AsteriskTenant } = await import('../../pbx/asterisk/tenant/tenant.model.js');
  const { AsteriskServer } = await import('../../pbx/asterisk/servers/server.model.js');
  const tenant = payload.tenantId ? await AsteriskTenant.getById(payload.tenantId) : null;
  const serverId = payload.serverId || tenant?.serverId;
  if (!serverId) return null;
  const server = await AsteriskServer.getById(serverId);
  if (!server) return null;
  const host = server.tlsFqdn || server.sshHost || server.baseDomain;
  if (!host) return null;
  return `wss://${host}:8089/ws`;
}

/**
 * Build the upstream Asterisk WebSocket URL for an account's PBX from its webphone settings.
 */
export function buildPbxWsUrl(settings) {
  const host = settings.webphone_ws_host || settings.ssh_host || settings.graphql_host || settings.host || '';
  if (!host) return null;
  const tls = settings.webphone_ws_tls !== false; // default to wss
  const port = Number(settings.webphone_ws_port) || 8089;
  const scheme = tls ? 'wss' : 'ws';
  return `${scheme}://${host}:${port}/ws`;
}

function close(ws, code, reason) {
  try {
    ws.close(code || 1011, String(reason || '').slice(0, 120));
  } catch {
    try { ws.terminate(); } catch { /* noop */ }
  }
}

/**
 * Attach the webphone signaling proxy to an existing HTTP(S) server. Handles the WebSocket
 * upgrade on config.webphone.wsPath; all other upgrades are left untouched.
 */
export function attachWebphoneProxy(server) {
  const wsPath = config.webphone.wsPath || '/webphone-ws';
  const wss = new WebSocketServer({
    noServer: true,
    // Negotiate the SIP subprotocol that SIP.js / JsSIP request.
    handleProtocols: (protocols) => (protocols.has('sip') ? 'sip' : false),
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname;
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      pathname = req.url;
    }
    if (pathname !== wsPath) {
      // Not ours — another handler (if any) will deal with it; otherwise destroy.
      return;
    }

    wss.handleUpgrade(req, socket, head, (clientWs) => {
      handleClient(clientWs, req).catch((err) => {
        logger.warn({ error: err.message }, 'Webphone proxy: client setup failed');
        close(clientWs, 1011, 'setup failed');
      });
    });
  });

  logger.info({ wsPath }, 'Webphone signaling proxy attached');
  return wss;
}

async function handleClient(clientWs, req) {
  // IMPORTANT: attach the client 'message' listener SYNCHRONOUSLY, before any await. The
  // 'ws' library drops 'message' events emitted while no listener is registered, and the
  // browser dialer (SIP.js) typically sends its first SIP frame immediately after the
  // socket opens — i.e. while we are still awaiting token/settings/upstream below. Buffer
  // those early frames here and flush them once the upstream PBX socket is open.
  const clientQueue = [];
  let upstreamWs = null;
  let upstreamOpen = false;

  const sendUpstream = (data) => {
    if (upstreamOpen && upstreamWs) {
      try { upstreamWs.send(data); } catch { /* noop */ }
    } else {
      clientQueue.push(data);
    }
  };
  const flushClientQueue = () => {
    if (!upstreamOpen || !upstreamWs) return;
    while (clientQueue.length) {
      try { upstreamWs.send(clientQueue.shift()); } catch { /* noop */ }
    }
  };

  clientWs.on('message', (data, isBinary) => sendUpstream(isBinary ? data : data.toString()));
  clientWs.on('close', (code, reason) => { if (upstreamWs) close(upstreamWs, code, reason); });
  clientWs.on('error', () => { if (upstreamWs) close(upstreamWs, 1011, 'client error'); });

  const url = new URL(req.url, 'http://localhost');
  const token = url.searchParams.get('token');
  const payload = verifyWebphoneToken(token);
  if (!payload) {
    logger.warn('Webphone proxy: rejected connection with invalid/expired token');
    return close(clientWs, 4401, 'unauthorized');
  }

  let upstreamUrl = null;
  let logCtx = {};
  if (payload.target === 'asterisk') {
    upstreamUrl = await resolveAsteriskUpstream(payload);
    if (!upstreamUrl) {
      return close(clientWs, 4404, 'no asterisk server');
    }
    logCtx = { target: 'asterisk', tenantId: payload.tenantId };
  } else {
    const settings = await AccountSettings.getFreepbxSettings(payload.accountId);
    if (!settings || !settings.webphone_enabled) {
      return close(clientWs, 4403, 'webphone not enabled for account');
    }
    upstreamUrl = buildPbxWsUrl(settings);
    if (!upstreamUrl) {
      return close(clientWs, 4404, 'no pbx configured');
    }
    logCtx = { target: 'freepbx', accountId: payload.accountId };
  }

  // Connect upstream to the PBX. Self-signed/expired certs on the PBX are accepted (the same
  // trust model as the GraphQL integration); the browser never sees this leg's cert, and
  // media is secured independently via DTLS-SRTP.
  upstreamWs = new WebSocket(upstreamUrl, 'sip', {
    rejectUnauthorized: false,
    handshakeTimeout: 15000,
  });

  upstreamWs.on('open', () => {
    upstreamOpen = true;
    flushClientQueue();
    logger.info({ ...logCtx, upstreamUrl }, 'Webphone proxy: upstream connected');
  });
  upstreamWs.on('message', (data, isBinary) => {
    try { clientWs.send(isBinary ? data : data.toString()); } catch { /* noop */ }
  });
  upstreamWs.on('close', (code, reason) => close(clientWs, code, reason));
  upstreamWs.on('error', (err) => {
    logger.warn({ error: err.message, upstreamUrl }, 'Webphone proxy: upstream error');
    close(clientWs, 1011, 'upstream error');
  });
}
