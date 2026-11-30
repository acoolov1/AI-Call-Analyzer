import { AsteriskTenant } from '../pbx/asterisk/tenant/tenant.model.js';
import { AsteriskServer } from '../pbx/asterisk/servers/server.model.js';
import { provisionTenant, deprovisionTenant } from '../pbx/asterisk/tenant/tenant-provisioning.service.js';
import { isAsteriskDbConfigured } from '../config/asterisk-database.js';
import { Account } from '../models/Account.js';
import { resolveTargetAccountId } from '../utils/account-scope.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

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

  /**
   * POST /integrations/asterisk/connect — provision a new tenant for this account on a
   * shared Asterisk server (new client => new tenant). Optional preferredServerId.
   */
  static async connect(req, res, next) {
    try {
      ensureConfigured();
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) throw new BadRequestError('No account context available');

      const tenant = await provisionTenant({
        accountId,
        preferredServerId: req.body?.serverId || null,
        limits: req.body?.limits || {},
      });
      logger.info({ accountId, tenantId: tenant.id, code: tenant.tenantCode }, 'Account connected to Asterisk tenant');
      res.status(201).json({ success: true, data: await serializeTenant(tenant) });
    } catch (error) {
      if (error.code === 'NO_CAPACITY') return next(new BadRequestError(error.message));
      if (error.code === 'ALREADY_TENANT') return next(new BadRequestError(error.message));
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/connect — disconnect (deprovision) this account's tenant. */
  static async disconnect(req, res, next) {
    try {
      ensureConfigured();
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) throw new BadRequestError('No account context available');
      const tenant = await AsteriskTenant.findByAccountId(accountId);
      if (!tenant) throw new NotFoundError('Asterisk tenant');
      await deprovisionTenant(tenant.id);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }
}
