import { AsteriskServer } from './server.model.js';

/**
 * Choose which Asterisk server a new tenant should land on.
 *
 * Phase 1 strategy: least-loaded online server that still has capacity
 * (tenantCount < maxTenants). An explicit preferredServerId wins if it has room.
 * This keeps tenants spread across the fleet while leaving room to grow into
 * region/affinity-based placement later.
 */
export async function pickServerForNewTenant(preferredServerId = null) {
  const servers = await AsteriskServer.listWithCounts();
  const eligible = servers.filter(
    (s) => s.status === 'online' && (s.tenantCount ?? 0) < (s.maxTenants ?? 0)
  );

  if (!eligible.length) {
    const reason = servers.length
      ? 'All Asterisk servers are offline or at capacity'
      : 'No Asterisk servers are registered';
    const err = new Error(reason);
    err.code = 'NO_CAPACITY';
    throw err;
  }

  if (preferredServerId) {
    const preferred = eligible.find((s) => s.id === preferredServerId);
    if (preferred) return preferred;
  }

  eligible.sort((a, b) => (a.tenantCount ?? 0) - (b.tenantCount ?? 0));
  return eligible[0];
}
