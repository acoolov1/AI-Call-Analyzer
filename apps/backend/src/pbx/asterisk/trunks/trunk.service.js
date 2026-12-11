import { AsteriskTrunk } from './trunk.model.js';
import { TenantTrunkAccess } from './trunk-access.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { trunkObjectName, tenantOwner, systemOwner } from './trunk.generator.js';
import { amiListActions } from '../connection/ami.client.js';
import { NotFoundError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';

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

/** Revoke a tenant's access to a system trunk. The caller re-applies the tenant's config. */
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
 * Each trunk is judged on its own PJSIP objects, never on box-wide lists:
 *   - register trunks  -> their outbound-registration Status ("Registered"), from
 *     PJSIPShowRegistrationsOutbound (`pjsip show registrations`).
 *   - IP / no-register -> their AOR contact answering OPTIONS qualify ("Reachable"), from
 *     PJSIPShowEndpoint (`pjsip show endpoint <name>`).
 * Qualify RTT is attached when available, for either kind.
 */
export async function getTrunkStatuses(tenant) {
  const server = await AsteriskServer.getByIdWithSecrets(tenant.serverId);
  if (!server) return {};
  const owned = await AsteriskTrunk.listByTenant(tenant.id);
  const connected = await AsteriskTrunk.listSystemByIds(await TenantTrunkAccess.listTrunkIds(tenant.id));
  // Owned trunks use the tenant object-name prefix; connected system trunks use the `sys-`
  // prefix. One AMI session covers both groups, keyed back to trunk ids.
  return readTrunkStatuses(server, [
    { owner: tenantOwner(tenant), trunks: owned },
    { owner: systemOwner(), trunks: connected },
  ], tenant.id);
}

/** Live status for a box's SYSTEM trunks (same signals as getTrunkStatuses, box-scoped). */
export async function getSystemTrunkStatuses(serverId) {
  const server = await AsteriskServer.getByIdWithSecrets(serverId);
  if (!server) return {};
  const trunks = await AsteriskTrunk.listBySystem(serverId);
  return readTrunkStatuses(server, [{ owner: systemOwner(), trunks }], serverId);
}

/**
 * Status reader for one or more owner groups in a single AMI session. Each group is
 * `{ owner, trunks }`; PJSIP object names are built per group (so tenant-prefixed and
 * `sys-`-prefixed trunks can be queried together) and mapped back to trunk ids. `logId` is
 * only used for log context.
 */
async function readTrunkStatuses(server, groups, logId) {
  // PJSIP object name (= registration/endpoint/AOR name) -> trunk id. Every trunk starts
  // offline; register trunks start "Unregistered" until proven otherwise.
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
  const names = Object.keys(nameToId);
  if (!names.length) return statuses;

  let registrations;
  let endpoints;
  try {
    [registrations, ...endpoints] = await amiListActions(server, [
      { action: 'PJSIPShowRegistrationsOutbound' },
      ...names.map((name) => ({ action: 'PJSIPShowEndpoint', params: { Endpoint: name } })),
    ]);
  } catch (err) {
    logger.warn({ logId, error: err.message }, 'Trunk status query failed');
    return {};
  }

  // Only OutboundRegistrationDetail rows are read; the AuthDetail rows in the same response
  // carry the password and are ignored.
  for (const r of registrations.events) {
    if (r.Event !== 'OutboundRegistrationDetail') continue;
    const id = nameToId[r.ObjectName];
    if (!id) continue;
    const status = String(r.Status || '').trim();
    statuses[id].registration = status || 'Unregistered';
    if (/^registered/i.test(status)) statuses[id].online = true;
  }

  // A trunk Asterisk hasn't loaded (e.g. disabled) has no endpoint and stays offline.
  endpoints.forEach(({ events }, i) => {
    const status = statuses[nameToId[names[i]]];
    for (const c of events) {
      if (c.Event !== 'ContactStatusDetail' || c.Status !== 'Reachable') continue;
      // Register trunks are judged by their registration; IP trunks come online here.
      if (status.registration === null) status.online = true;
      if (c.RoundtripUsec) status.rttMs = Math.round(Number(c.RoundtripUsec) / 1000);
    }
  });

  return statuses;
}
