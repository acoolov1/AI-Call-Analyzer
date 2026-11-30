import { Client } from 'ssh2';
import { logger } from '../../../utils/logger.js';
import { FreePbxSshService } from './freepbx-ssh.service.js';
import { FreepbxGraphqlService } from './freepbx-graphql.service.js';
import { Extension } from '../../../core/models/Extension.js';
import { DeviceExtension } from '../../../core/models/DeviceExtension.js';
import { DeviceProvisionLog } from '../../../core/models/DeviceProvisionLog.js';

// ---------------------------------------------------------------------------
// SSH helpers (reused from freepbx-extensions-overview.service.js)
// ---------------------------------------------------------------------------

async function execWithTimeout(conn, command, timeoutMs = 30000) {
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { conn.end(); } catch {}
      reject(new Error(`SSH command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    conn.exec(command, { pty: false }, (err, stream) => {
      if (err) { clearTimeout(timer); return reject(err); }
      let stdout = '';
      let stderr = '';
      stream
        .on('close', (code) => {
          clearTimeout(timer);
          const out = String(stdout || '');
          const errText = String(stderr || '');
          if (code && code !== 0) return reject(new Error(errText.trim() || out.trim() || `SSH command failed (code ${code})`));
          resolve(out + (errText ? `\n${errText}` : ''));
        })
        .on('data', (d) => (stdout += d.toString('utf-8')));
      stream.stderr.on('data', (d) => (stderr += d.toString('utf-8')));
    });
  });
}

function stripPort(host) {
  const value = String(host || '').trim();
  if (!value) return null;
  if (value.startsWith('[') && value.includes(']')) return value.replace(/^\[/, '').replace(/\].*$/, '');
  if (value.includes(':') && (value.match(/\./g) || []).length >= 1) return value.split(':')[0];
  return value;
}

function extractUriHost(uri) {
  const m = String(uri || '').match(/@([^;>\s]+)/);
  return m ? stripPort(m[1]) : null;
}

function extractContactHost(line) {
  const m = String(line || '').match(/@([^\s;>]+)/);
  return m ? stripPort(m[1]) : null;
}

function extractViaAddress(line) {
  const m = String(line || '').match(/Via Address:\s*([^\s]+)/i);
  return m ? stripPort(m[1]) : null;
}

function normalizeContactStatus(raw) {
  const v = String(raw || '').trim();
  if (v === 'Avail' || v === 'Available') return 'Avail';
  if (v === 'Unavail' || v === 'Unavailable') return 'Unavail';
  return 'Unknown';
}

function bestOf(a, b) {
  const rank = (s) => (s === 'Avail' ? 2 : s === 'Unavail' ? 1 : 0);
  return rank(b) > rank(a) ? b : a;
}

function parseRegistrarContacts(registrarOutput) {
  const registrarContactsByEndpoint = {};
  const text = String(registrarOutput || '');
  if (!text || text.includes('No entry')) return registrarContactsByEndpoint;

  text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('/registrar/contact/'))
    .forEach((line) => {
      const idx = line.indexOf(':');
      if (idx < 0) return;
      const keyPart = line.slice(0, idx).trim();
      const jsonPart = line.slice(idx + 1).trim();
      try {
        const obj = JSON.parse(jsonPart);
        const keyMatch = keyPart.match(/^\/registrar\/contact\/([^;]+);@([^:]+)$/);
        const endpointFromKey = keyMatch?.[1] ? String(keyMatch[1]) : null;
        const hashFromKey = keyMatch?.[2] ? String(keyMatch[2]) : null;
        const endpoint = endpointFromKey || (obj?.endpoint ? String(obj.endpoint) : null);
        const sourceIp = extractUriHost(obj?.uri);
        if (endpoint && hashFromKey && sourceIp) {
          registrarContactsByEndpoint[endpoint] ||= [];
          registrarContactsByEndpoint[endpoint].push({ hash: hashFromKey, ip: sourceIp });
        }
      } catch {
        // ignore malformed
      }
    });
  return registrarContactsByEndpoint;
}

function findRegistrarIp(registrarContactsByEndpoint, endpoint, hashPrefix) {
  if (!endpoint || !hashPrefix) return null;
  const list = registrarContactsByEndpoint[endpoint] || [];
  const match = list.find((c) => c.hash.startsWith(hashPrefix) || hashPrefix.startsWith(c.hash));
  return match?.ip || null;
}

function parseEndpointContacts(statusOutput) {
  const statusMap = {};
  const contactEntriesByEndpoint = {};
  const text = String(statusOutput || '').trim();
  if (!text || text.includes('ERROR')) return { statusMap, contactEntriesByEndpoint };

  let currentEndpoint = null;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('Endpoint:')) {
      const parts = trimmed.split(/\s+/);
      if (parts.length >= 2) {
        const endpointPart = parts[1].split('/')[0];
        if (endpointPart.startsWith('<')) { currentEndpoint = null; continue; }
        currentEndpoint = endpointPart;
        statusMap[currentEndpoint] = 'offline';
        contactEntriesByEndpoint[currentEndpoint] ||= [];
      }
      continue;
    }

    if (currentEndpoint && trimmed.startsWith('Contact:')) {
      const parts = trimmed.split(/\s+/);
      const fallbackIp = extractContactHost(trimmed);
      const idx = parts.findIndex((p) => p === 'Avail' || p === 'Available' || p === 'Unavail' || p === 'Unavailable');
      const status = idx >= 0 ? normalizeContactStatus(parts[idx]) : 'Unknown';
      const hashPrefix = idx > 0 ? parts[idx - 1] : null;
      contactEntriesByEndpoint[currentEndpoint].push({ hashPrefix, status, fallbackIp });
      if (status === 'Avail') statusMap[currentEndpoint] = 'online';
      continue;
    }

    if (currentEndpoint && trimmed.toLowerCase().includes('via address:')) {
      const viaIp = extractViaAddress(trimmed);
      if (viaIp) contactEntriesByEndpoint[currentEndpoint].push({ hashPrefix: null, status: 'Unknown', fallbackIp: viaIp });
    }
  }

  return { statusMap, contactEntriesByEndpoint };
}

function buildRegistrationsMap({ registrarContactsByEndpoint, contactEntriesByEndpoint }) {
  const registrationsMap = {};

  for (const [endpoint, entries] of Object.entries(contactEntriesByEndpoint || {})) {
    const ipToStatus = new Map();

    for (const entry of entries || []) {
      const ip = findRegistrarIp(registrarContactsByEndpoint, endpoint, entry.hashPrefix) || entry.fallbackIp || null;
      if (!ip) continue;
      const prev = ipToStatus.get(ip) || 'Unknown';
      ipToStatus.set(ip, bestOf(prev, entry.status || 'Unknown'));
    }

    for (const rc of registrarContactsByEndpoint[endpoint] || []) {
      if (!ipToStatus.has(rc.ip)) ipToStatus.set(rc.ip, 'Unknown');
    }

    registrationsMap[endpoint] = Array.from(ipToStatus.entries())
      .map(([ip, status]) => ({ ip, status }))
      .sort((a, b) => {
        const rank = (s) => (s === 'Avail' ? 2 : s === 'Unavail' ? 1 : 0);
        const r = rank(b.status) - rank(a.status);
        return r !== 0 ? r : a.ip.localeCompare(b.ip);
      });
  }

  return registrationsMap;
}

// ---------------------------------------------------------------------------
// Overview service
// ---------------------------------------------------------------------------

export class FreepbxExtensionsOverviewService {
  /**
   * Fetch extensions via GraphQL + PJSIP status via SSH.
   * Reconcile cache in extensions table atomically.
   * Operates on accountId (account-scoped).
   */
  static async getOverview({ accountId, freepbxSettings }) {
    const settings = freepbxSettings;
    const startedAt = new Date();

    // 1) Fetch extension list from GraphQL (no fallback — fail hard)
    let gqlExtensions = [];
    try {
      const result = await FreepbxGraphqlService.fetchAllExtensions(settings);
      gqlExtensions = (result.extensions || []).filter((e) => /^\d+$/.test(e.extensionId));
    } catch (err) {
      logger.error({ err: err?.message || String(err), accountId }, 'GraphQL fetchAllExtensions failed');
      throw new Error('GraphQL API is unreachable. Check your FreePBX connection settings.');
    }

    // 2) Fetch PJSIP status + registrar contacts via SSH
    let statusMap = {};
    let registrationsMap = {};
    let sshOk = false;
    try {
      const sshConfig = FreePbxSshService.getSshConfig(settings);
      const conn = new Client();

      await new Promise((resolve, reject) => {
        conn
          .on('ready', resolve)
          .on('error', reject)
          .connect({ ...sshConfig, privateKey: sshConfig.privateKey });
      });

      let statusOut = '';
      let registrarOut = '';
      try {
        statusOut = await execWithTimeout(conn, `asterisk -rx "pjsip show endpoints" 2>&1`, 20000);
        registrarOut = await execWithTimeout(conn, `asterisk -rx "database show registrar" 2>&1`, 20000);
        sshOk = true;
      } finally {
        try { conn.end(); } catch {}
      }

      const { statusMap: sm, contactEntriesByEndpoint } = parseEndpointContacts(statusOut);
      statusMap = sm;
      const registrarContactsByEndpoint = parseRegistrarContacts(registrarOut);
      registrationsMap = buildRegistrationsMap({ registrarContactsByEndpoint, contactEntriesByEndpoint });
    } catch (err) {
      logger.warn({ err: err?.message || String(err), accountId }, 'SSH PJSIP status fetch failed');
    }

    // 3) Reconcile DB cache (atomic batch upsert + prune) + fetch device data
    const [extRows, devicesByExt, lastProvisionByExt] = await Promise.all([
      Extension.findByAccount(accountId),
      DeviceExtension.listDeviceSummariesByAccount(accountId),
      DeviceProvisionLog.findLatestByAccountGroupedByExtNumber(accountId),
    ]);
    try {
      await Extension.batchUpsertPbx(
        accountId,
        gqlExtensions.map((e) => ({
          extensionId: e.extensionId,
          name: e.name,
          outboundCid: e.outboundCid,
          tech: e.tech,
          dial: e.dial,
          vmEnabled: e.vmEnabled,
          sipSecret: e.extPassword,
        })),
        { seenAt: startedAt }
      );
    } catch (err) {
      logger.error({ err: err?.message || String(err), accountId }, 'Failed to reconcile extensions cache');
    }

    // 4) Build response from live GraphQL data only
    const source = gqlExtensions.map((e) => ({
      extensionId: e.extensionId,
      name: e.name,
      outboundCid: e.outboundCid || '',
      vmEnabled: e.vmEnabled !== false,
      vmPassword: e.vmPassword || '',
      extPassword: e.extPassword || '',
      tech: e.tech || 'pjsip',
      dial: e.dial || '',
    }));

    // Build maps from the DB-cached extensions
    const assignedUserMap = new Map();
    const extTypeMap = new Map();
    const voicemailToEmailMap = new Map();
    const webphoneMap = new Map();
    // WebRTC extensions (the auto-provisioned per-extension webphone endpoints) are a
    // WiseCall-internal concept and must never surface in the extensions list. We hide them
    // by both their WiseCall-only `type === 'webrtc'` tag and the set of webphone_webrtc_ext
    // numbers (covers rows tagged before a cache sync refreshes the type).
    const webrtcExtSet = new Set();
    for (const ext of extRows) {
      if (ext.assignedUser) {
        assignedUserMap.set(ext.extNumber, ext.assignedUser);
      }
      if (ext.type) {
        extTypeMap.set(ext.extNumber, ext.type);
      }
      if (ext.voicemailToEmail) {
        voicemailToEmailMap.set(ext.extNumber, ext.voicemailToEmail);
      }
      if (ext.webphoneWebrtcExt) {
        webrtcExtSet.add(String(ext.webphoneWebrtcExt).trim());
      }
      webphoneMap.set(ext.extNumber, {
        webphoneEnabled: Boolean(ext.webphoneEnabled),
        webphoneWebrtcExt: ext.webphoneWebrtcExt || null,
        webphoneStatus: ext.webphoneStatus || null,
        webphoneProvisionedAt: ext.webphoneProvisionedAt || null,
      });
    }

    const visibleSource = source.filter((e) => {
      if (webrtcExtSet.has(String(e.extensionId).trim())) return false;
      if ((extTypeMap.get(e.extensionId) || 'user') === 'webrtc') return false;
      return true;
    });

    const enriched = visibleSource.map((e) => {
      const regs = registrationsMap[e.extensionId] || [];
      const ips = regs.map((r) => r.ip);
      const devices = devicesByExt.get(e.extensionId) || [];
      const last = lastProvisionByExt.get(e.extensionId) || null;
      const webphone = webphoneMap.get(e.extensionId) || {
        webphoneEnabled: false,
        webphoneWebrtcExt: null,
        webphoneStatus: null,
        webphoneProvisionedAt: null,
      };
      // Live registration presence of the paired (hidden) webrtc endpoint, derived from the
      // same `pjsip show endpoints` status we already fetched for the desk endpoint. True only
      // when the webphone is enabled and its browser endpoint is currently registered/reachable.
      const webphoneRegistered = Boolean(
        sshOk &&
          webphone.webphoneEnabled &&
          webphone.webphoneWebrtcExt &&
          statusMap[String(webphone.webphoneWebrtcExt)] === 'online',
      );
      return {
        ...e,
        type: extTypeMap.get(e.extensionId) || 'user',
        status: sshOk ? (statusMap[e.extensionId] || 'offline') : 'offline',
        ips: sshOk ? ips : [],
        devices,
        deviceCount: devices.length,
        assignedUser: assignedUserMap.get(e.extensionId) || null,
        voicemailToEmail: voicemailToEmailMap.get(e.extensionId) || null,
        ...webphone,
        webphoneRegistered,
        lastProvision: last
          ? {
              status: last.status,
              remoteIp: last.remoteIp,
              createdAt: last.createdAt,
            }
          : null,
      };
    });

    return {
      totalCount: enriched.length,
      extensions: enriched,
      graphqlOk: true,
      sshOk,
    };
  }
}
