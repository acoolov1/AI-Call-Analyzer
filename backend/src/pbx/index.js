import { PBX_PROVIDER } from './provider.interface.js';
import { isAsteriskDbConfigured } from '../config/asterisk-database.js';
import { AsteriskTenant } from './asterisk/tenant/tenant.model.js';
import { logger } from '../utils/logger.js';

/**
 * Resolve which PBX backend an account uses.
 *
 * Routing is intentionally decoupled from the Supabase `accounts` schema: an account
 * is an Asterisk account iff it has an ACTIVE row in the local tenants table.
 * Everything else (including accounts with no mapping) defaults to FreePBX, so the
 * existing behavior is completely preserved.
 *
 * @param {string} accountId
 * @returns {Promise<'freepbx'|'asterisk'>}
 */
export async function getProviderType(accountId) {
  if (!accountId || !isAsteriskDbConfigured()) {
    return PBX_PROVIDER.FREEPBX;
  }

  try {
    const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
    return tenant ? PBX_PROVIDER.ASTERISK : PBX_PROVIDER.FREEPBX;
  } catch (error) {
    // Never let an Asterisk-DB hiccup break FreePBX accounts.
    logger.warn({ accountId, error: error.message }, 'getProviderType fell back to freepbx');
    return PBX_PROVIDER.FREEPBX;
  }
}

/**
 * Resolve the active provider descriptor for an account.
 * For Asterisk accounts this includes the tenant record (code, domain, server, ...).
 *
 * @param {string} accountId
 * @returns {Promise<{ type: 'freepbx'|'asterisk', tenant: object|null }>}
 */
export async function getProvider(accountId) {
  const type = await getProviderType(accountId);
  if (type !== PBX_PROVIDER.ASTERISK) {
    return { type: PBX_PROVIDER.FREEPBX, tenant: null };
  }
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  return { type: PBX_PROVIDER.ASTERISK, tenant };
}

export { PBX_PROVIDER };
