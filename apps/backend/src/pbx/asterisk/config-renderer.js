import { AsteriskExtension } from './extensions/extension.model.js';
import { AsteriskTrunk } from './trunks/trunk.model.js';
import { TenantTrunkAccess } from './trunks/trunk-access.model.js';
import { AsteriskCos } from './routing/cos.model.js';
import { AsteriskOutboundRoute } from './routing/outbound-route.model.js';
import { AsteriskInboundRoute } from './routing/inbound-route.model.js';
import { AsteriskNumber } from './numbers/number.model.js';
import { callerIdResolver } from './numbers/caller-id.js';
import { sipDigits } from './numbers/phone-number.js';
import { generateTenantExtensionFiles } from './extensions/extension.generator.js';
import { generateTrunkFiles, trunkObjectName, tenantOwner, systemOwner } from './trunks/trunk.generator.js';
import { generateRoutingFiles } from './routing/route.generator.js';

/**
 * Renders the Asterisk config files ({ path, content }) from the database. Pure read: no
 * server access and no DB writes, so the apply layer and the snapshot check produce the
 * exact same output.
 *
 * On-server layout (profile.paths.wisecallRoot, default /etc/asterisk/wisecall):
 *   <root>/<tenantIdTag>/   every file for one tenant
 *   <root>/_system/         the box's shared system trunks
 *   <root>/includes/        aggregate includes, written by the apply layer
 */

export function tenantDir(profile, tenant) {
  return `${profile.paths.wisecallRoot}/${tenant.tenantIdTag}`;
}

/** The leading underscore keeps it from colliding with a tenant tag ("t<code>"). */
export function systemDir(profile) {
  return `${profile.paths.wisecallRoot}/_system`;
}

/**
 * Trunk id -> PJSIP object name for every trunk a tenant may route over: its own trunks plus
 * the system trunks it is connected to.
 */
async function trunkNamesForTenant(tenant) {
  const names = new Map();
  for (const t of await AsteriskTrunk.listByTenant(tenant.id)) {
    names.set(t.id, trunkObjectName(tenantOwner(tenant), t));
  }
  const connected = await AsteriskTrunk.listSystemByIds(await TenantTrunkAccess.listTrunkIds(tenant.id));
  for (const t of connected) names.set(t.id, trunkObjectName(systemOwner(), t));
  return names;
}

/** Every config file for one tenant: extensions, voicemail, trunks and routing. */
export async function renderTenantConfig(tenant, profile) {
  const dir = tenantDir(profile, tenant);

  const [exts, classes, trunks, trunkNames, routesRaw, inbound, numbersRaw] = await Promise.all([
    AsteriskExtension.listByTenantWithSecrets(tenant.id),
    AsteriskCos.listByTenant(tenant.id),
    AsteriskTrunk.listByTenantWithSecrets(tenant.id),
    trunkNamesForTenant(tenant),
    AsteriskOutboundRoute.listByTenant(tenant.id),
    AsteriskInboundRoute.listByTenant(tenant.id),
    AsteriskNumber.listByTenant(tenant.id),
  ]);
  const callerIds = callerIdResolver(numbersRaw);

  // Each endpoint lands in its Class of Service context; no class means the tenant default.
  const slugById = new Map(classes.map((c) => [c.id, c.slug]));
  const defaultSlug = (classes.find((c) => c.isDefault) || {}).slug || 'default';
  for (const e of exts) {
    e.cosSlug = (e.cosId && slugById.get(e.cosId)) || defaultSlug;
    e.outboundCallerId = callerIds.forExtension(e);
  }

  // Routes dial trunks by PJSIP object name; trunks that no longer exist are dropped.
  const routes = routesRaw.map((r) => ({
    ...r,
    trunkObjects: (r.trunkIds || []).map((id) => trunkNames.get(id)).filter(Boolean),
    callerId: callerIds.forRoute(r),
  }));

  // Routed numbers land like inbound routes; carriers deliver the DID as E.164 digits.
  const extensionById = new Map(exts.map((e) => [e.id, e.extension]));
  const numbers = numbersRaw
    .filter((n) => n.destType === 'hangup' || (n.destType === 'extension' && extensionById.has(n.extensionId)))
    .map((n) => ({
      did: sipDigits(n.number),
      destType: n.destType,
      destValue: n.destType === 'extension' ? extensionById.get(n.extensionId) : '',
    }));

  return [
    ...generateTenantExtensionFiles(tenant, exts, dir),
    ...generateTrunkFiles(tenantOwner(tenant), trunks, dir),
    ...generateRoutingFiles(tenant, { routes, classes, numbers, inbound }, dir),
  ];
}

/** The box-level system trunk files for one server. */
export async function renderSystemConfig(serverId, profile) {
  const trunks = await AsteriskTrunk.listBySystemWithSecrets(serverId);
  return generateTrunkFiles(systemOwner(), trunks, systemDir(profile));
}
