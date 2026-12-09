import { AsteriskTenant } from '../tenant/tenant.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { isAsteriskDbConfigured } from '../db.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.ts';
import { BadRequestError } from '../../../utils/errors.ts';

function ensureConfigured() {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError(
      'The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.'
    );
  }
}

/** Serialize a tenant for the account-facing Integration page, folding in server info. */
async function serializeTenant(tenant) {
  if (!tenant) return null;
  const server = await AsteriskServer.getById(tenant.serverId);
  return {
    ...tenant,
    server: server
      ? {
          id: server.id,
          name: server.name,
          baseDomain: server.baseDomain,
          status: server.status,
          asteriskVersion: server.asteriskVersion,
        }
      : null,
  };
}

/**
 * Per-account Asterisk tenant connection, read by the console. Gated by `accounts.*`.
 */
export class AsteriskTenantController {
  /**
   * GET /integrations/asterisk/tenant — current account's Asterisk tenant.
   * Returns { tenant }. tenant is null when the account has no provisioned tenant yet.
   */
  static async getTenant(req, res, next) {
    try {
      ensureConfigured();
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) throw new BadRequestError('No account context available');
      const tenant = await AsteriskTenant.findByAccountId(accountId);
      res.json({ success: true, data: { tenant: await serializeTenant(tenant) } });
    } catch (error) {
      next(error);
    }
  }

  /** GET /integrations/asterisk/available-servers — servers with capacity for a new tenant. */
  static async availableServers(req, res, next) {
    try {
      ensureConfigured();
      const servers = await AsteriskServer.listWithCounts();
      const data = servers.map((s) => ({
        id: s.id,
        name: s.name,
        baseDomain: s.baseDomain,
        status: s.status,
        tenantCount: s.tenantCount,
        maxTenants: s.maxTenants,
        hasCapacity: s.status === 'online' && (s.tenantCount ?? 0) < (s.maxTenants ?? 0),
      }));
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
}
