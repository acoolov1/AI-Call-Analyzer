import { AsteriskTrunk } from './trunk.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { generateTenantTrunkFiles, trunkObjectName } from './trunk.generator.js';
import { tenantDir, ensureIncludeChain, reloadAsterisk } from '../apply.service.js';
import { putFile } from '../connection/ssh.client.js';
import { amiListAction } from '../connection/ami.client.js';
import { getVersionProfile } from '../version-profiles/index.js';
import { logger } from '../../../utils/logger.js';

/**
 * Regenerate and apply ALL of a tenant's trunk config to its Asterisk server: generate the
 * object-type PJSIP files + the inbound landing context, push them via SFTP, ensure the
 * include chain, then reload. DB is the source of truth; files are derived. Mirrors
 * applyExtensions exactly so both share the same apply mechanics.
 */
export async function applyTrunks(tenantId) {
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

  const trunks = await AsteriskTrunk.listByTenantWithSecrets(tenantId);
  const profile = getVersionProfile(server.asterisk_version || server.target_version);
  const dir = tenantDir(profile, tenant);

  const files = generateTenantTrunkFiles(tenant, trunks, dir);
  for (const file of files) {
    await putFile(server, file.path, file.content);
  }
  await ensureIncludeChain(server, profile);
  const result = await reloadAsterisk(server);
  logger.info({ tenantId, count: trunks.length }, 'Applied tenant trunks');
  return result;
}

/**
 * Live trunk status, read over AMI (never throws — returns {} on total failure so the UI
 * shows "unknown"). Keyed by trunk id:
 *   { "<uuid>": { online: true, rttMs: 30, registration: "Registered" } }
 *
 * This mirrors how FreePBX 17's Reports → Asterisk Info page judges a trunk (see its
 * asteriskinfo module): the "Registries" panel reads `pjsip show registrations`
 * (AMI PJSIPShowRegistrationsOutbound) for trunks that register, and reachability/qualify
 * (`pjsip show contacts`) is only meaningful for trunks that don't register. So:
 *   - register trunks  -> judged by their outbound-registration Status ("Registered").
 *   - IP / no-register -> judged by their AOR contact answering OPTIONS qualify (Reachable).
 * Qualify RTT is attached when available, for either kind.
 */
export async function getTrunkStatuses(tenant) {
  const server = await AsteriskServer.getByIdWithSecrets(tenant.serverId);
  if (!server) return {};

  const trunks = await AsteriskTrunk.listByTenant(tenant.id);
  // Map the PJSIP object name (= registration/endpoint/AOR name) back to the trunk id, and
  // seed every trunk offline. Register trunks start as "Unregistered" until proven otherwise.
  const nameToId = {};
  const statuses = {};
  for (const t of trunks) {
    nameToId[trunkObjectName(tenant, t)] = t.id;
    statuses[t.id] = {
      online: false,
      rttMs: null,
      registration: t.register === 'send' ? 'Unregistered' : null,
    };
  }

  let anySignal = false;

  // (1) Outbound registration status — the primary signal for register trunks, exactly like
  //     FreePBX's "Registries" panel. We only read OutboundRegistrationDetail events; the
  //     AuthDetail events in the same response carry the password and are ignored.
  try {
    const regs = await amiListAction(server, 'PJSIPShowRegistrationsOutbound', 10000);
    anySignal = true;
    for (const r of regs) {
      if (r.Event !== 'OutboundRegistrationDetail') continue;
      const id = nameToId[r.ObjectName];
      if (!id) continue;
      const status = String(r.Status || '').trim();
      statuses[id].registration = status || 'Unregistered';
      if (/^registered/i.test(status)) statuses[id].online = true;
    }
  } catch (err) {
    logger.warn({ tenantId: tenant.id, error: err.message }, 'Trunk registration status query failed');
  }

  // (2) Qualify/contact reachability — authoritative for IP/no-register trunks, and a bonus
  //     RTT for register trunks whose provider answers OPTIONS.
  try {
    const contacts = await amiListAction(server, 'PJSIPShowContacts', 10000);
    anySignal = true;
    for (const c of contacts) {
      if (c.Event && c.Event !== 'ContactList') continue;
      const name =
        c.Endpoint ||
        c.AOR ||
        c.Aor ||
        (c.ObjectName && String(c.ObjectName).split(';')[0]) ||
        (c.Uri && (c.Uri.match(/sip:([^@;]+)@/) || [])[1]);
      const id = name && nameToId[name];
      if (!id) continue;
      if (/reachable/i.test(c.Status || '')) {
        const rttMs = c.RoundtripUsec ? Math.round(Number(c.RoundtripUsec) / 1000) : null;
        // Register trunks are judged by (1); IP trunks come online here.
        if (statuses[id].registration === null) statuses[id].online = true;
        if (rttMs != null) statuses[id].rttMs = rttMs;
      }
    }
  } catch (err) {
    logger.warn({ tenantId: tenant.id, error: err.message }, 'Trunk contact status query failed');
  }

  return anySignal ? statuses : {};
}
