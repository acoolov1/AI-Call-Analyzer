import { AsteriskTenant } from '../tenant/tenant.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { AsteriskTrunk } from '../trunks/trunk.model.js';
import { TenantTrunkAccess } from '../trunks/trunk-access.model.js';
import { AsteriskOutboundRoute } from './outbound-route.model.js';
import { AsteriskInboundRoute } from './inbound-route.model.js';
import { AsteriskCos } from './cos.model.js';
import { generateRoutingFiles } from './route.generator.js';
import { trunkObjectName, tenantOwner, systemOwner } from '../trunks/trunk.generator.js';
import { tenantDir, ensureIncludeChain, reloadAsterisk } from '../apply.service.js';
import { putFile } from '../connection/ssh.client.js';
import { getVersionProfile } from '../version-profiles/index.js';
import { logger } from '../../../utils/logger.js';

/**
 * Build a map of trunk id -> globally-unique PJSIP object name for every trunk a tenant may
 * route over: its OWN trunks (tenantOwner prefix) plus the SYSTEM trunks it is connected to
 * (systemOwner "sys-" prefix). Mirrors how listTenantTrunks resolves a tenant's trunk set.
 */
async function buildTrunkNameMap(tenant) {
  const map = new Map();
  const owned = await AsteriskTrunk.listByTenant(tenant.id);
  for (const t of owned) map.set(t.id, trunkObjectName(tenantOwner(tenant), t));

  const ids = await TenantTrunkAccess.listTrunkIds(tenant.id);
  const connected = await AsteriskTrunk.listSystemByIds(ids);
  const sysOwner = systemOwner();
  for (const t of connected) map.set(t.id, trunkObjectName(sysOwner, t));
  return map;
}

/**
 * Regenerate and apply ALL of a tenant's routing config (outbound routes, classes of service,
 * inbound DIDs) to its Asterisk server: generate the dialplan files, push via SFTP, ensure the
 * include chain, then reload. DB is the source of truth. Mirrors applyExtensions/applyTrunks.
 */
export async function applyRouting(tenantId) {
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

  // Make sure a default class always exists so endpoints pointing at <prefix>cos-default
  // resolve even before any custom class is created.
  await AsteriskCos.ensureDefault(tenantId);

  const [routesRaw, classes, inbound, trunkNames] = await Promise.all([
    AsteriskOutboundRoute.listByTenant(tenantId),
    AsteriskCos.listByTenant(tenantId),
    AsteriskInboundRoute.listByTenant(tenantId),
    buildTrunkNameMap(tenant),
  ]);

  // Resolve each route's ordered trunk ids to PJSIP object names (dropping any unknown/removed).
  const routes = routesRaw.map((r) => ({
    ...r,
    trunkObjects: (r.trunkIds || []).map((id) => trunkNames.get(id)).filter(Boolean),
  }));

  const profile = getVersionProfile(server.asterisk_version || server.target_version);
  const dir = tenantDir(profile, tenant);

  const files = generateRoutingFiles(tenant, { routes, classes, inbound }, dir);
  for (const file of files) {
    await putFile(server, file.path, file.content);
  }
  await ensureIncludeChain(server, profile);
  const result = await reloadAsterisk(server);
  logger.info(
    { tenantId, routes: routes.length, classes: classes.length, inbound: inbound.length },
    'Applied tenant routing'
  );
  return result;
}
