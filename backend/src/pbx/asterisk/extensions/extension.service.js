import { AsteriskExtension } from './extension.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { AsteriskCos } from '../routing/cos.model.js';
import { generateTenantExtensionFiles } from './extension.generator.js';
import { tenantDir, ensureIncludeChain, reloadAsterisk } from '../apply.service.js';
import { putFile } from '../connection/ssh.client.js';
import { amiListAction } from '../connection/ami.client.js';
import { getVersionProfile } from '../version-profiles/index.js';
import { logger } from '../../../utils/logger.js';

/**
 * Regenerate and apply ALL of a tenant's extension config to its Asterisk server:
 * generate the object-type PJSIP files + dialplan, push them via SFTP, ensure the
 * include chain, then reload. DB is the source of truth; files are derived.
 *
 * Returns the reload result. Throws if the tenant/server can't be resolved.
 */
export async function applyExtensions(tenantId) {
  const tenant = await AsteriskTenant.getById(tenantId);
  if (!tenant) {
    const err = new Error('Tenant not found');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const server = await AsteriskServer.getByIdWithSecrets(tenant.serverId);
  if (!server) {
    const err = new Error('Tenant server not found');
    err.code = 'NOT_FOUND';
    throw err;
  }

  const exts = await AsteriskExtension.listByTenantWithSecrets(tenantId);

  // Resolve each extension's Class of Service slug so its endpoint lands in the right
  // dialplan context (<prefix>cos-<slug>). A null cos_id falls back to the tenant default.
  const classes = await AsteriskCos.listByTenant(tenantId);
  const slugById = new Map(classes.map((c) => [c.id, c.slug]));
  const defaultSlug = (classes.find((c) => c.isDefault) || {}).slug || 'default';
  for (const e of exts) {
    e.cosSlug = (e.cosId && slugById.get(e.cosId)) || defaultSlug;
  }

  const profile = getVersionProfile(server.asterisk_version || server.target_version);
  const dir = tenantDir(profile, tenant);

  const files = generateTenantExtensionFiles(tenant, exts, dir);
  for (const file of files) {
    await putFile(server, file.path, file.content);
  }
  await ensureIncludeChain(server, profile);
  const result = await reloadAsterisk(server);
  logger.info({ tenantId, count: exts.length }, 'Applied tenant extensions');
  return result;
}

/**
 * Live registration status for a tenant's extensions, read over AMI via
 * PJSIPShowContacts (the same signal FreePBX/VitalPBX use). Returns a map keyed by the
 * device SIP username (= PJSIP endpoint name, e.g. "t1003-500"):
 *   { "t1003-500": { online: true, rttMs: 32 }, ... }
 *
 * Never throws: on any AMI/SSH failure it returns {} so the UI simply shows "unknown"
 * rather than erroring. An endpoint is "online" if any of its contacts is Reachable.
 */
export async function getExtensionStatuses(tenant) {
  const server = await AsteriskServer.getByIdWithSecrets(tenant.serverId);
  if (!server) return {};

  // FreePBX-style baseline: enumerate every KNOWN device and default it to offline, then
  // flip to online only where a reachable contact exists. (FreePBX reads the full endpoint
  // set from `pjsip show endpoints`; we're the source of truth, so we seed from the DB.)
  const exts = await AsteriskExtension.listByTenant(tenant.id);
  const statuses = {};
  for (const e of exts) {
    for (const d of (e.devices || [])) {
      if (d.sipUsername) statuses[d.sipUsername] = { online: false, rttMs: null, ip: null };
    }
  }

  let contacts;
  try {
    contacts = await amiListAction(server, 'PJSIPShowContacts', 10000);
  } catch (err) {
    // AMI unreachable: return {} so the UI shows "unknown" rather than a false "offline".
    logger.warn({ tenantId: tenant.id, error: err.message }, 'Extension status query failed');
    return {};
  }

  for (const c of contacts) {
    // The endpoint/AOR name is our globally-prefixed object name (t<tag>-<ext>). The
    // contact Uri's user part is the most reliable source of it in practice.
    const name =
      c.AOR || c.Aor || c.Endpoint || c.EndpointName ||
      (c.Uri && (c.Uri.match(/sip:([^@;]+)@/) || [])[1]);
    if (!name || !(name in statuses)) continue; // only this tenant's known devices
    const reachable = /reachable/i.test(c.Status || '');
    if (reachable) {
      const rttMs = c.RoundtripUsec ? Math.round(Number(c.RoundtripUsec) / 1000) : null;
      // Registrant source IP: host part of the contact Uri (sip:user@host:port), falling
      // back to ViaAddress. Already in this AMI payload, so no extra query.
      const ipMatch = c.Uri && c.Uri.match(/@([^;:>]+)/);
      const ip = (ipMatch && ipMatch[1]) || (c.ViaAddress ? String(c.ViaAddress).split(':')[0] : null) || null;
      statuses[name] = { online: true, rttMs: rttMs ?? statuses[name].rttMs, ip };
    }
  }
  return statuses;
}
