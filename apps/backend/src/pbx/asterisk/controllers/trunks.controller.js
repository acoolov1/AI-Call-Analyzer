import { AsteriskTrunk } from '../trunks/trunk.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import {
  getTrunkStatuses,
  listTenantTrunks,
  listAvailableSystemTrunks,
  connectSystemTrunk,
  disconnectSystemTrunk,
} from '../trunks/trunk.service.js';
import { applyTenantConfig } from '../apply.service.js';
import { parseTrunkBody, validateCoherence } from '../trunks/trunk.input.js';
import { isAsteriskDbConfigured } from '../db.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.ts';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';

function ensureConfigured() {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError(
      'The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.'
    );
  }
}

async function resolveTenant(req) {
  const accountId = await resolveTargetAccountId(req);
  if (!accountId) throw new BadRequestError('No account context available');
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  if (!tenant) throw new BadRequestError('This account is not connected to an Asterisk tenant.');
  return tenant;
}

/**
 * Per-account Asterisk trunks (external SIP provider lines). Gated by
 * asterisk_integration.view/edit. DB is the source of truth; every change regenerates +
 * reloads the tenant's PJSIP/dialplan on the server.
 */
export class AsteriskTrunkController {
  /** GET /integrations/asterisk/trunks */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      // Owned (scope=tenant, editable) + connected system trunks (scope=system, read-only).
      const trunks = await listTenantTrunks(tenant);
      res.json({
        success: true,
        data: { tenant: { id: tenant.id, domain: tenant.domain, tenantIdTag: tenant.tenantIdTag }, trunks },
      });
    } catch (error) {
      next(error);
    }
  }

  /** GET /integrations/asterisk/trunks/system-available — box system trunks + connected flag. */
  static async availableSystem(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const trunks = await listAvailableSystemTrunks(tenant);
      res.json({ success: true, data: { trunks } });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/trunks/system/:trunkId/access — connect to a system trunk. */
  static async connectSystem(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      await connectSystemTrunk(tenant, req.params.trunkId);
      const trunks = await listTenantTrunks(tenant);
      res.json({
        success: true,
        data: { tenant: { id: tenant.id, domain: tenant.domain, tenantIdTag: tenant.tenantIdTag }, trunks },
      });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/trunks/system/:trunkId/access — disconnect a system trunk. */
  static async disconnectSystem(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      await disconnectSystemTrunk(tenant, req.params.trunkId);
      // Routes may still dial this trunk; re-render them without it.
      try {
        await applyTenantConfig(tenant.id);
      } catch (applyErr) {
        logger.error({ tenantId: tenant.id, trunkId: req.params.trunkId, error: applyErr.message }, 'Trunk disconnect apply failed');
        return res.json({ success: true, warning: `Disconnected but applying to Asterisk failed: ${applyErr.message}` });
      }
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  /** GET /integrations/asterisk/trunks/status — live reachability map (over AMI). */
  static async status(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const statuses = await getTrunkStatuses(tenant);
      res.json({ success: true, data: statuses });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/trunks */
  static async create(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const input = parseTrunkBody(req.body || {}, { partial: false });

      if (await AsteriskTrunk.existsInTenant(tenant.id, input.name)) {
        throw new BadRequestError(`A trunk named "${input.name}" already exists for this tenant.`);
      }
      // IP trunks never register and carry no credentials.
      if (input.authMode === 'ip') {
        input.register = 'none';
        input.authUsername = '';
        input.authPassword = '';
      }
      validateCoherence({ ...input, authPasswordPresent: Boolean(input.authPassword) });

      const created = await AsteriskTrunk.create({ tenantId: tenant.id, ...input });

      try {
        await applyTenantConfig(tenant.id);
      } catch (applyErr) {
        logger.error({ tenantId: tenant.id, trunk: input.name, error: applyErr.message }, 'Trunk apply failed');
        return res.status(201).json({
          success: true,
          data: created,
          warning: `Trunk saved but applying to Asterisk failed: ${applyErr.message}`,
        });
      }

      logger.info({ tenantId: tenant.id, trunk: input.name }, 'Asterisk trunk created');
      res.status(201).json({ success: true, data: created });
    } catch (error) {
      next(error);
    }
  }

  /** PATCH /integrations/asterisk/trunks/:id */
  static async update(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await AsteriskTrunk.getById(req.params.id);
      if (!existing || existing.tenantId !== tenant.id) throw new NotFoundError('Trunk');

      const input = parseTrunkBody(req.body || {}, { partial: true });
      if (input.name && input.name !== existing.name && (await AsteriskTrunk.existsInTenant(tenant.id, input.name))) {
        throw new BadRequestError(`A trunk named "${input.name}" already exists for this tenant.`);
      }

      const eff = { ...existing, ...input };
      if (eff.authMode === 'ip') {
        input.register = 'none';
        input.authUsername = '';
        input.authPassword = '';
        eff.register = 'none';
        eff.authUsername = '';
      }
      validateCoherence({
        ...eff,
        authPasswordPresent: input.authPassword !== undefined ? Boolean(input.authPassword) : existing.hasAuthPassword,
      });

      const updated = await AsteriskTrunk.update(existing.id, input);
      try {
        await applyTenantConfig(tenant.id);
      } catch (applyErr) {
        logger.error({ tenantId: tenant.id, trunkId: existing.id, error: applyErr.message }, 'Trunk update apply failed');
        return res.json({
          success: true,
          data: updated,
          warning: `Trunk updated but applying to Asterisk failed: ${applyErr.message}`,
        });
      }
      res.json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  }

  /** GET /integrations/asterisk/trunks/:id/secret — reveal decrypted auth password. */
  static async secret(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const trunk = await AsteriskTrunk.getByIdInternal(req.params.id);
      if (!trunk || trunk.tenantId !== tenant.id) throw new NotFoundError('Trunk');
      res.json({ success: true, data: { name: trunk.name, authUsername: trunk.authUsername, authPassword: trunk.authPassword } });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/trunks/:id */
  static async remove(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const trunk = await AsteriskTrunk.getById(req.params.id);
      if (!trunk || trunk.tenantId !== tenant.id) throw new NotFoundError('Trunk');
      await AsteriskTrunk.remove(trunk.id);
      await applyTenantConfig(tenant.id);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }
}
