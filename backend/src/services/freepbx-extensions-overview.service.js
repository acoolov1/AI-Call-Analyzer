import { Client } from 'ssh2';
import { logger } from '../utils/logger.js';
import { FreePbxSshService } from './freepbx-ssh.service.js';
import { ProvisionLog } from '../models/ProvisionLog.js';
import { Extension } from '../models/Extension.js';

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        const next = line[i + 1];
        if (next === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  out.push(cur);
  return out;
}

function parseCsv(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 1) return { headers: [], rows: [] };
  const headers = parseCsvLine(lines[0]).map((h) => String(h || '').trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length !== headers.length) continue;
    const row = {};
    for (let j = 0; j < headers.length; j++) row[headers[j]] = cols[j] ?? '';
    rows.push(row);
  }
  return { headers, rows };
}

function mapRowToExtension(row) {
  const extensionId = String(row?.extension || row?.extensionId || '').trim();
  const tech = String(row?.tech || '').trim() || 'pjsip';
  const dial = String(row?.dial || '').trim();
  const name = row?.name !== undefined ? String(row.name) : '';
  const outboundCid = row?.outboundcid !== undefined ? String(row.outboundcid || '') : '';
  const vmEnableRaw = String(row?.voicemail_enable ?? '').trim().toLowerCase();
  const vmEnabled = vmEnableRaw === 'yes' || vmEnableRaw === 'true' || vmEnableRaw === 'enabled';
  const secret = row?.secret !== undefined ? String(row.secret || '') : '';

  return {
    extensionId,
    name: name ? name : null,
    outboundCid,
    vmEnabled,
    vmPassword: '',
    extPassword: secret,
    tech,
    dial,
  };
}

async function execWithTimeout(conn, command, timeoutMs = 30000) {
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        conn.end();
      } catch {}
      reject(new Error(`SSH command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    conn.exec(command, { pty: false }, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        return reject(err);
      }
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
  // IPv4/hostname with port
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
        if (endpointPart.startsWith('<')) {
          currentEndpoint = null;
          continue;
        }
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

export class FreepbxExtensionsOverviewService {
  /**
   * One SSH session total:
   * - Bulkhandler export (extensions list/config)
   * - Asterisk runtime (PJSIP endpoint status + registrar contacts for Source IPs)
   *
   * DB (no SSH):
   * - Yealink provisions (MAC + stored model)
   * - Provision logs (last provision time/result per extension)
   */
  static async getOverview({ userId, freepbxSettings }) {
    const settings = freepbxSettings;
    const sshConfig = FreePbxSshService.getSshConfig(settings);

    const conn = new Client();
    let csvText = '';
    let statusOut = '';
    let registrarOut = '';
    const startedAt = new Date();
    let pbxOk = false;

    try {
      await new Promise((resolve, reject) => {
        conn
          .on('ready', resolve)
          .on('error', reject)
          .connect({ ...sshConfig, privateKey: sshConfig.privateKey });
      });

      // 1) Export extensions CSV (FreePBX bulkhandler)
      const exportCmd =
        `php -r 'require_once \"/etc/freepbx.conf\"; ` +
        `$f=FreePBX::Create(); $f->Bulkhandler()->export(\"extensions\", array());' 2>&1`;
      csvText = await execWithTimeout(conn, exportCmd, 120000);

      // 2) Runtime status (Asterisk)
      statusOut = await execWithTimeout(conn, `asterisk -rx \"pjsip show endpoints\" 2>&1`, 20000);
      registrarOut = await execWithTimeout(conn, `asterisk -rx \"database show registrar\" 2>&1`, 20000);
      pbxOk = true;
    } finally {
      try {
        conn.end();
      } catch {}
    }

    const { headers, rows } = parseCsv(csvText);
    const liveExtensions = headers.length
      ? rows
          .map(mapRowToExtension)
          .filter((e) => /^\d+$/.test(e.extensionId))
          .filter((e) => String(e.tech || '').toLowerCase() === 'pjsip')
      : [];

    const { statusMap, contactEntriesByEndpoint } = parseEndpointContacts(statusOut);
    const registrarContactsByEndpoint = parseRegistrarContacts(registrarOut);
    const registrationsMap = buildRegistrationsMap({ registrarContactsByEndpoint, contactEntriesByEndpoint });

    // DB: extensions (provision fields live here) + last provision logs
    const [extRows, lastLogs] = await Promise.all([
      Extension.findByUser(userId),
      ProvisionLog.findLatestByUser(userId),
    ]);
    const extMap = {};
    for (const r of extRows || []) extMap[String(r.extensionId)] = r;
    const lastLogMap = {};
    for (const l of lastLogs || []) lastLogMap[String(l.extensionId)] = l;

    // Reconcile cache from PBX only if PBX fetch/export succeeded AND CSV parsed as valid.
    if (pbxOk && headers.length > 0) {
      try {
        for (const e of liveExtensions) {
          await Extension.upsertPbx(
            userId,
            {
              extensionId: e.extensionId,
              name: e.name,
              outboundCid: e.outboundCid,
              tech: e.tech,
              dial: e.dial,
              vmEnabled: e.vmEnabled,
              sipSecret: e.extPassword,
            },
            { seenAt: startedAt }
          );
        }
        // Auto-delete anything not seen (ONLY after a successful PBX refresh).
        await Extension.deleteMissingSince(userId, startedAt.toISOString());
      } catch (err) {
        // If DB cache update fails, do not break the endpoint; we can still return live PBX data.
        logger.error({ err: err?.message || String(err), userId }, 'Failed to reconcile extensions cache');
      }
    }

    const source = pbxOk && headers.length > 0
      ? liveExtensions
      : (extRows || []).map((r) => ({
          extensionId: String(r.extensionId),
          name: r.name,
          outboundCid: r.outboundCid || '',
          vmEnabled: r.vmEnabled !== false,
          vmPassword: '',
          extPassword: r.sipSecret || '',
          tech: r.tech || 'pjsip',
          dial: r.dial || '',
        }));

    const enriched = source.map((e) => {
      const regs = registrationsMap[e.extensionId] || [];
      const ips = regs.map((r) => r.ip);
      const row = extMap[e.extensionId] || null;
      const last = lastLogMap[e.extensionId] || null;
      return {
        ...e,
        status: pbxOk ? (statusMap[e.extensionId] || 'offline') : 'offline',
        ips: pbxOk ? ips : [],
        provision: row?.macAddress
          ? {
              macAddress: row.macAddress,
              model: row.deviceModel || '',
              sipPort: row.sipPort || 5060,
              transportType: row.transportType ?? 0,
              lineKeys: Array.isArray(row.lineKeys) ? row.lineKeys : [],
              hasWebPassword: Boolean(row.hasWebPassword),
            }
          : null,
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
    };
  }
}

