import { AsteriskTenant } from '../tenant/tenant.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { isAsteriskDbConfigured } from '../db.js';
import { Account } from '../../../core/models/Account.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { BadRequestError } from '../../../utils/errors.js';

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
 * Per-account Asterisk tenant connection. Gated by `asterisk_integration.view/edit`.
 * This is the page that sits alongside (and is independent of) FreePBX Integration.
 */
export class AsteriskTenantController {
  /**
   * GET /integrations/asterisk/tenant — current account's PBX platform + Asterisk tenant.
   * Returns { pbxPlatform, tenant }. tenant is null for FreePBX accounts (and for Asterisk
   * accounts whose provisioning failed — the UI uses pbxPlatform to tell those apart).
   */
  static async getTenant(req, res, next) {
    try {
      ensureConfigured();
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) throw new BadRequestError('No account context available');
      const tenant = await AsteriskTenant.findByAccountId(accountId);
      let pbxPlatform = 'freepbx';
      try {
        const account = await Account.findById(accountId);
        pbxPlatform = account?.pbxPlatform || 'freepbx';
      } catch {
        // Account lookup is best-effort; default to freepbx.
      }
      res.json({ success: true, data: { pbxPlatform, tenant: await serializeTenant(tenant) } });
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
