import { AsteriskTrunk } from './trunk.model.js';
import { TenantTrunkAccess } from './trunk-access.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { generateTrunkFiles, trunkObjectName, tenantOwner, systemOwner } from './trunk.generator.js';
import { tenantDir, systemDir, ensureIncludeChain, reloadAsterisk } from '../apply.service.js';
import { putFile } from '../connection/ssh.client.js';
import { amiListAction } from '../connection/ami.client.js';
import { getVersionProfile } from '../version-profiles/index.js';
import { NotFoundError } from '../../../utils/errors.js';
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

  const files = generateTrunkFiles(tenantOwner(tenant), trunks, dir);
  for (const file of files) {
    await putFile(server, file.path, file.content);
  }
  await ensureIncludeChain(server, profile);
  const result = await reloadAsterisk(server);
  logger.info({ tenantId, count: trunks.length }, 'Applied tenant trunks');
  return result;
}

/**
 * Regenerate and apply ALL of a box's SYSTEM trunk config. Same mechanics as applyTrunks, but
 * scoped to the server (not a tenant): generated into the shared `_system` folder with the
 * "sys-" object prefix and the box-level `from-system-trunk` landing context.
 */
export async function applySystemTrunks(serverId) {
  const server = await AsteriskServer.getByIdWithSecrets(serverId);
  if (!server) {
    const err = new Error('Server not found');
    err.code = 'NOT_FOUND';
    throw err;
  }

  const trunks = await AsteriskTrunk.listBySystemWithSecrets(serverId);
  const profile = getVersionProfile(server.asterisk_version || server.target_version);
  const dir = systemDir(profile);

  const files = generateTrunkFiles(systemOwner(), trunks, dir);
  for (const file of files) {
    await putFile(server, file.path, file.content);
  }
  await ensureIncludeChain(server, profile);
  const result = await reloadAsterisk(server);
  logger.info({ serverId, count: trunks.length }, 'Applied system trunks');
  return result;
}

// --- Tenant trunk listing (owned + connected system) and system-trunk connection ---

/**
 * The full set of trunks a tenant sees on its Trunks page: its OWN trunks (scope='tenant',
 * editable) plus any SYSTEM trunks it has been granted access to (scope='system', read-only).
 * Each item carries its `scope` so the UI can branch on Own vs Shared.
 */
export async function listTenantTrunks(tenant) {
  const owned = await AsteriskTrunk.listByTenant(tenant.id);
  const ids = await TenantTrunkAccess.listTrunkIds(tenant.id);
  const connected = await AsteriskTrunk.listSystemByIds(ids);
  return [...owned, ...connected];
}

/**
 * The system (box-level) trunks available to this tenant — i.e. every system trunk on the
 * tenant's server, annotated with whether the tenant is already connected. Public shape only
 * (tenants never see system-trunk secrets).
 */
export async function listAvailableSystemTrunks(tenant) {
  if (!tenant.serverId) return [];
  const sys = await AsteriskTrunk.listBySystem(tenant.serverId);
  const connectedIds = new Set(await TenantTrunkAccess.listTrunkIds(tenant.id));
  return sys.map((t) => ({ ...t, connected: connectedIds.has(t.id) }));
}

/** Load a system trunk and assert it belongs to the tenant's box (IDOR-safe). */
async function requireSystemTrunkOnTenantBox(tenant, trunkId) {
  const trunk = await AsteriskTrunk.getById(trunkId);
  if (!trunk || trunk.scope !== 'system' || trunk.serverId !== tenant.serverId) {
    throw new NotFoundError('System trunk');
  }
  return trunk;
}

/**
 * Grant a tenant access to a system trunk. Pure association — no Asterisk config is generated
 * or reloaded (routing is handled later by Outbound Routes).
 */
export async function connectSystemTrunk(tenant, trunkId) {
  const trunk = await requireSystemTrunkOnTenantBox(tenant, trunkId);
  await TenantTrunkAccess.grant(tenant.id, trunk.id);
  logger.info({ tenantId: tenant.id, trunkId: trunk.id, trunk: trunk.name }, 'Tenant connected to system trunk');
  return trunk;
}

/** Revoke a tenant's access to a system trunk. Pure association (no config change). */
export async function disconnectSystemTrunk(tenant, trunkId) {
  // Validate ownership when the trunk still exists; if it was deleted, the access row is gone
  // via ON DELETE CASCADE, so revoke is a harmless no-op.
  const trunk = await AsteriskTrunk.getById(trunkId);
  if (trunk && (trunk.scope !== 'system' || trunk.serverId !== tenant.serverId)) {
    throw new NotFoundError('System trunk');
  }
  await TenantTrunkAccess.revoke(tenant.id, trunkId);
  logger.info({ tenantId: tenant.id, trunkId }, 'Tenant disconnected from system trunk');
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
  const owned = await AsteriskTrunk.listByTenant(tenant.id);
  const connected = await AsteriskTrunk.listSystemByIds(await TenantTrunkAccess.listTrunkIds(tenant.id));
  // Owned trunks use the tenant object-name prefix; connected system trunks use the `sys-`
  // prefix. One AMI pass covers the whole box, keyed back to trunk ids across both groups.
  return readTrunkStatusesMulti(server, [
    { owner: tenantOwner(tenant), trunks: owned },
    { owner: systemOwner(), trunks: connected },
  ], tenant.id);
}

/** Live status for a box's SYSTEM trunks (same signals as getTrunkStatuses, box-scoped). */
export async function getSystemTrunkStatuses(serverId) {
  const server = await AsteriskServer.getByIdWithSecrets(serverId);
  if (!server) return {};
  const trunks = await AsteriskTrunk.listBySystem(serverId);
  return readTrunkStatuses(server, systemOwner(), trunks, serverId);
}

/**
 * Shared status reader for a single owner (tenant or system). `logId` is only used for log
 * context. Thin wrapper over readTrunkStatusesMulti.
 */
async function readTrunkStatuses(server, owner, trunks, logId) {
  return readTrunkStatusesMulti(server, [{ owner, trunks }], logId);
}

/**
 * Status reader for one or more owner groups in a single AMI pass. Each group is
 * `{ owner, trunks }`; PJSIP object names are built per-group (so tenant-prefixed and
 * `sys-`-prefixed trunks can be queried together) and mapped back to trunk ids.
 */
async function readTrunkStatusesMulti(server, groups, logId) {
  // Map the PJSIP object name (= registration/endpoint/AOR name) back to the trunk id, and
  // seed every trunk offline. Register trunks start as "Unregistered" until proven otherwise.
  const nameToId = {};
  const statuses = {};
  for (const { owner, trunks } of groups) {
    for (const t of trunks) {
      nameToId[trunkObjectName(owner, t)] = t.id;
      statuses[t.id] = {
        online: false,
        rttMs: null,
        registration: t.register === 'send' ? 'Unregistered' : null,
      };
    }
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
    logger.warn({ logId, error: err.message }, 'Trunk registration status query failed');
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
    logger.warn({ logId, error: err.message }, 'Trunk contact status query failed');
  }

  return anySignal ? statuses : {};
}
