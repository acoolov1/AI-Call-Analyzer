import { AsteriskTenant } from '../tenant/tenant.model.js';
import { applyTenantConfig } from '../apply.service.js';
import { isAsteriskDbConfigured } from '../db.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.ts';
import { BadRequestError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';

/** Request helpers shared by the per-account Asterisk controllers. */

export function ensureConfigured() {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError(
      'The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.'
    );
  }
}

/** The request's account's active Asterisk tenant, or a clear error. */
export async function resolveTenant(req) {
  const accountId = await resolveTargetAccountId(req);
  if (!accountId) throw new BadRequestError('No account context available');
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  if (!tenant) throw new BadRequestError('This account is not connected to an Asterisk tenant.');
  return tenant;
}

/**
 * Apply the tenant's config after a saved change. Returns a warning when the apply fails; the
 * change itself is kept. `context` is logged with the failure.
 */
export async function applyAndWarn(tenantId, context) {
  try {
    await applyTenantConfig(tenantId);
    return null;
  } catch (error) {
    logger.error({ tenantId, ...context, error: error.message }, 'Tenant apply failed');
    return `Saved but applying to Asterisk failed: ${error.message}`;
  }
}
