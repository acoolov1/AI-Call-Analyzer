import { AsteriskTenant } from './tenant.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { mintTenantCode, buildTenantIdentity } from './tenant-code.js';
import { pickServerForNewTenant } from '../servers/placement.service.js';
import { removeTenantConfig } from '../apply.service.js';
import { applyRouting } from '../routing/route.service.js';
import { applyExtensions } from '../extensions/extension.service.js';
import { execOnce } from '../connection/ssh.client.js';
import { logger } from '../../../utils/logger.ts';

/**
 * Quick SSH liveness probe for the target box. Throws SERVER_UNREACHABLE (with a clear
 * message) when the server can't be reached, so account/tenant creation fails fast and
 * cleanly instead of writing a tenant row and dying mid-apply against a dead box.
 */
async function assertServerReachable(serverWithSecrets) {
  if (!serverWithSecrets) {
    const err = new Error('Target Asterisk server not found');
    err.code = 'SERVER_UNREACHABLE';
    throw err;
  }
  try {
    await execOnce(serverWithSecrets, 'echo wisecall-ping', 8000);
  } catch (error) {
    const err = new Error(`Asterisk server "${serverWithSecrets.name}" is unreachable: ${error.message}`);
    err.code = 'SERVER_UNREACHABLE';
    throw err;
  }
}

/**
 * Create a new Asterisk tenant for a wisecall account:
 *   1. ensure the account isn't already an Asterisk tenant
 *   2. pick a server with capacity (or honor preferredServerId; sign-ups only use servers
 *      marked to take them)
 *   3. mint a globally-unique tenant code + derive its domain identity
 *   4. persist the tenant row (status=provisioning)
 *   5. push the tenant's routing + extension config and include chain, then reload
 *   6. mark the tenant active
 */
export async function provisionTenant({ accountId, preferredServerId = null, forSignup = false, limits = {} }) {
  const existing = await AsteriskTenant.findByAccountId(accountId);
  if (existing && existing.status !== 'disabled') {
    const err = new Error('Account is already connected to an Asterisk tenant');
    err.code = 'ALREADY_TENANT';
    throw err;
  }

  const server = await pickServerForNewTenant(preferredServerId, { forSignup });

  // Preflight: the target box must answer over SSH before we create any tenant state.
  const serverWithSecrets = await AsteriskServer.getByIdWithSecrets(server.id);
  await assertServerReachable(serverWithSecrets);

  const code = await mintTenantCode();
  const identity = buildTenantIdentity(code, server.baseDomain);

  const tenant = await AsteriskTenant.create({
    accountId,
    serverId: server.id,
    tenantCode: identity.tenantCode,
    domain: identity.domain,
    contextPrefix: identity.contextPrefix,
    tenantIdTag: identity.tenantIdTag,
    limits,
    status: 'provisioning',
  });

  try {
    // Push the tenant's real (still empty) config so it works before anything is added:
    // routing seeds the default Class of Service context, extensions the internal context
    // with its feature codes (*97, *98, *43) and the voicemail context.
    await applyRouting(tenant.id);
    await applyExtensions(tenant.id);
    return AsteriskTenant.setStatus(tenant.id, 'active');
  } catch (error) {
    logger.error({ accountId, tenantId: tenant.id, error: error.message }, 'Tenant provisioning failed');
    await AsteriskTenant.setStatus(tenant.id, 'error');
    const err = new Error(`Tenant provisioning failed: ${error.message}`);
    err.code = 'PROVISION_FAILED';
    throw err;
  }
}

/** Tear down a tenant's on-server config and remove its mapping. */
export async function deprovisionTenant(tenantId) {
  const tenant = await AsteriskTenant.getById(tenantId);
  if (!tenant) return;
  try {
    const serverWithSecrets = await AsteriskServer.getByIdWithSecrets(tenant.serverId);
    if (serverWithSecrets) {
      await removeTenantConfig(serverWithSecrets, tenant);
    }
  } catch (error) {
    logger.warn({ tenantId, error: error.message }, 'removeTenantConfig failed; removing mapping anyway');
  }
  await AsteriskTenant.remove(tenantId);
}
