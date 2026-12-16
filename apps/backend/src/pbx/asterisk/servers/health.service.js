import https from 'node:https';
import { AsteriskServer } from './server.model.js';
import { sipSettings } from './sip-settings.js';
import { execOnce } from '../connection/ssh.client.js';
import { amiLogin } from '../connection/ami.client.js';
import { getVersionProfile } from '../version-profiles/index.js';
import { logger } from '../../../utils/logger.ts';

function parseAsteriskVersion(raw) {
  if (!raw) return null;
  // "Asterisk 22.1.0" -> "22.1.0"
  const m = raw.match(/Asterisk\s+([0-9][0-9.]*)/i);
  return m ? m[1] : raw.trim() || null;
}

// Pull a single marker line (e.g. "__WC_OS__Debian GNU/Linux 12 (bookworm)") out of combined stdout.
function parseMarker(raw, marker) {
  if (!raw) return null;
  const m = raw.match(new RegExp(`${marker}(.*)`));
  const val = m ? m[1].trim() : '';
  return val || null;
}

/**
 * Whether the HTTP TLS listener (WSS for webphones, on the WSS port) presents a certificate
 * WiseCall trusts, for the node FQDN when one is set. Makes one complete HTTPS request (any
 * status will do) so Asterisk sees a normal exchange and close, not a dropped handshake.
 */
function probeTls(server, timeoutMs = 8000) {
  const host = server.tls_fqdn || server.ssh_host;
  const port = sipSettings(server.sip_settings).wssPort;
  return new Promise((resolve) => {
    const req = https.request({
      host,
      port,
      path: '/',
      agent: false,
      headers: { Connection: 'close' },
      ...(server.tls_fqdn ? { servername: server.tls_fqdn } : {}),
      rejectUnauthorized: true,
      timeout: timeoutMs,
    }, (res) => {
      const validTo = res.socket.getPeerCertificate()?.valid_to;
      res.resume();
      res.once('end', () => resolve({ host, port, ok: true, expiresAt: validTo ? new Date(validTo).toISOString() : null }));
    });
    req.once('timeout', () => req.destroy(new Error('Timed out')));
    req.once('error', (e) => resolve({
      host,
      port,
      ok: false,
      error: e.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ? 'Self-signed certificate' : e.message,
    }));
    req.end();
  });
}

/**
 * Composite reachability/health probe for a single server:
 *   - ssh:      can we open an SSH session + read the Asterisk version
 *   - version:  installed major version vs the server's target_version
 *   - include:  is the wisecall include wired into stock pjsip.conf/extensions.conf
 *   - ami:      does AMI login succeed (over an SSH tunnel to the box's loopback)
 *   - tls:      does the WSS port present a trusted certificate (the TLS dot; it doesn't
 *               affect the overall status, so a new box can take tenants before its cert)
 *
 * Returns per-check results plus an overall status, and persists the snapshot onto
 * the server row (last_health / last_health_at / status / asterisk_version).
 */
export async function checkServerHealth(serverId) {
  const server = await AsteriskServer.getByIdWithSecrets(serverId);
  if (!server) {
    const err = new Error('Server not found');
    err.code = 'NOT_FOUND';
    throw err;
  }

  const profile = getVersionProfile(server.target_version);
  const checks = {
    ssh: { ok: false },
    version: { ok: false },
    include: { ok: false },
    ami: { ok: false },
    tls: { ok: false },
  };
  let detectedVersion = null;
  let detectedOs = null;
  let detectedKernel = null;

  // SSH + version + os/kernel + include-present (single connection worth of commands).
  try {
    const verRes = await execOnce(
      server,
      'asterisk -V 2>/dev/null; echo "__WC_KERNEL__$(uname -r)"; ( . /etc/os-release 2>/dev/null; echo "__WC_OS__$PRETTY_NAME" )',
      20000
    );
    checks.ssh = { ok: true };
    detectedVersion = parseAsteriskVersion(verRes.stdout);
    detectedKernel = parseMarker(verRes.stdout, '__WC_KERNEL__');
    detectedOs = parseMarker(verRes.stdout, '__WC_OS__');
    const major = detectedVersion ? detectedVersion.split('.')[0] : null;
    checks.version = {
      ok: Boolean(major),
      detected: detectedVersion,
      target: server.target_version,
      matchesTarget: major ? major === String(server.target_version) : false,
    };

    const stockPjsip = `${profile.paths.etc}/pjsip.conf`;
    const stockExt = `${profile.paths.etc}/extensions.conf`;
    const incRes = await execOnce(
      server,
      `grep -qs 'wisecall/includes/pjsip.inc' ${stockPjsip} && grep -qs 'wisecall/includes/extensions.inc' ${stockExt} && echo present || echo missing`,
      20000
    );
    checks.include = { ok: incRes.stdout.trim() === 'present' };
  } catch (error) {
    checks.ssh = { ok: false, error: error.message };
  }

  [checks.ami, checks.tls] = await Promise.all([amiLogin(server), probeTls(server)]);

  // Overall status: online if SSH works; degraded if any secondary check fails (TLS aside).
  let status;
  if (!checks.ssh.ok) {
    status = 'offline';
  } else if (checks.ami.ok && checks.include.ok && checks.version.ok) {
    status = 'online';
  } else {
    status = 'degraded';
  }

  const snapshot = {
    status,
    checks,
    checkedAt: new Date().toISOString(),
    osVersion: detectedOs || undefined,
    kernelVersion: detectedKernel || undefined,
  };

  try {
    await AsteriskServer.setHealth(serverId, {
      status,
      lastHealth: snapshot,
      asteriskVersion: detectedVersion || undefined,
    });
  } catch (error) {
    logger.warn({ serverId, error: error.message }, 'Failed to persist health snapshot');
  }

  return { ...snapshot, asteriskVersion: detectedVersion };
}
