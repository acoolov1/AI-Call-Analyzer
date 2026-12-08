import { AsteriskExtension } from './extension.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { amiListAction } from '../connection/ami.client.js';
import { logger } from '../../../utils/logger.ts';

/**
 * Live registration status for a tenant's extensions, read over AMI via
 * PJSIPShowContacts (the standard live-status signal). Returns a map keyed by the
 * device SIP username (= PJSIP endpoint name, e.g. "t1003-500"):
 *   { "t1003-500": { online: true, rttMs: 32 }, ... }
 *
 * Never throws: on any AMI/SSH failure it returns {} so the UI simply shows "unknown"
 * rather than erroring. An endpoint is "online" if any of its contacts is Reachable.
 */
export async function getExtensionStatuses(tenant) {
  const server = await AsteriskServer.getByIdWithSecrets(tenant.serverId);
  if (!server) return {};

  // Baseline: enumerate every KNOWN device and default it to offline, then
  // flip to online only where a reachable contact exists. (We're the source of truth,
  // so we seed the full device set from the DB rather than from `pjsip show endpoints`.)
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
