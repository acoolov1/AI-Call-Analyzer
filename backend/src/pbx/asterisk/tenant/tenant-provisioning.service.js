import { AsteriskTenant } from './tenant.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { mintTenantCode, buildTenantIdentity } from './tenant-code.js';
import { pickServerForNewTenant } from '../servers/placement.service.js';
import { applyTenant, removeTenantConfig } from '../apply.service.js';
import { logger } from '../../../utils/logger.js';

/**
 * Create a new Asterisk tenant for a wisecall account:
 *   1. ensure the account isn't already an Asterisk tenant
 *   2. pick a server with capacity (or honor preferredServerId)
 *   3. mint a globally-unique tenant code + derive its domain identity
 *   4. persist the tenant row (status=provisioning)
 *   5. push the on-server config skeleton + include chain, then reload
 *   6. mark the tenant active
 */
export async function provisionTenant({ accountId, preferredServerId = null, limits = {} }) {
  const existing = await AsteriskTenant.findByAccountId(accountId);
  if (existing && existing.status !== 'disabled') {
    const err = new Error('Account is already connected to an Asterisk tenant');
    err.code = 'ALREADY_TENANT';
    throw err;
  }

  const server = await pickServerForNewTenant(preferredServerId);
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
    const serverWithSecrets = await AsteriskServer.getByIdWithSecrets(server.id);
    await applyTenant(serverWithSecrets, tenant);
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
