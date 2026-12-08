import { PhoneNumber } from '../../../core/models/Number.js';
import { AsteriskInboundRoute } from '../routing/inbound-route.model.js';
import { AsteriskExtension } from '../extensions/extension.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { applyTenantConfig } from '../apply.service.js';
import { isAsteriskDbConfigured } from '../db.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.ts';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';

/**
 * Numbers are WiseCall-core DID records (the `numbers` table). Giving a number a destination
 * creates/updates a blank-CallerID Asterisk inbound route (DID -> extension|hangup) on the
 * account's tenant. Removing the destination (or the number) tears that route down. The
 * standalone Inbound Routes page manages the full set of routes (including CID-specific ones);
 * this page is the simple "point a DID at an extension" view. DB is the source of truth.
 */

const DEST_TYPES = new Set(['none', 'extension', 'hangup']);

function ensureConfigured() {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError(
      'The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.'
    );
  }
}

function normalizeDestType(value) {
  const t = String(value || 'none').trim().toLowerCase();
  return DEST_TYPES.has(t) ? t : 'none';
}

function destinationLabel(destType, destValue) {
  if (destType === 'extension') return destValue ? `Extension ${destValue}` : 'Extension';
  if (destType === 'hangup') return 'Hangup';
  return null;
}

/** Resolve the account's active Asterisk tenant, or null when the account has none. */
async function resolveTenant(req) {
  const accountId = await resolveTargetAccountId(req);
  if (!accountId) throw new BadRequestError('No account context available');
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  return { accountId, tenant };
}

/** Blank-CallerID inbound routes keyed by the DID's normalized form. */
async function loadBlankCidRoutes(tenantId) {
  const routes = await AsteriskInboundRoute.listByTenant(tenantId);
  return routes
    .filter((route) => !String(route.cid || '').trim())
    .map((route) => ({ ...route, normalizedDid: PhoneNumber.normalizeNumber(route.did) }));
}

function findRouteForNumber(routes, numberRecord) {
  const normalized = PhoneNumber.normalizeNumber(numberRecord?.number || numberRecord?.normalizedNumber || '');
  if (!normalized) return null;
  return routes.find((route) => route.normalizedDid === normalized) || null;
}

function mapNumber(number, route = null) {
  const destType = route ? route.destType : 'none';
  const destValue = route?.destValue || '';
  return {
    ...number,
    isAssigned: Boolean(route),
    routeId: route?.id || null,
    destType,
    destValue,
    description: route?.description || null,
    destinationLabel: destinationLabel(destType, destValue),
  };
}

/** Validate an 'extension' destination points at one of the tenant's extensions. */
async function validateDestination(tenantId, destType, destValue) {
  if (destType !== 'extension') return;
  const ext = String(destValue || '').trim();
  if (!ext) throw new BadRequestError('Select a destination extension.');
  if (!(await AsteriskExtension.existsInTenant(tenantId, ext))) {
    throw new BadRequestError(`Extension ${ext} does not exist for this account.`);
  }
}

/**
 * Create / update / remove the blank-CID inbound route backing a number, then regenerate and
 * reload the tenant's dialplan. Returns an optional warning string if the reload failed.
 */
async function syncNumberRoute(tenant, { numberRecord, destType, destValue, description }) {
  const routes = await loadBlankCidRoutes(tenant.id);
  const currentRoute = findRouteForNumber(routes, numberRecord);
  const wantsRoute = destType === 'extension' || destType === 'hangup';

  if (!wantsRoute) {
    if (currentRoute) {
      await AsteriskInboundRoute.remove(currentRoute.id);
      return applyAndWarn(tenant.id, { did: numberRecord.number });
    }
    return null;
  }

  await validateDestination(tenant.id, destType, destValue);

  if (currentRoute) {
    await AsteriskInboundRoute.update(currentRoute.id, {
      did: numberRecord.number,
      cid: '',
      description: description || '',
      destType,
      destValue: destType === 'extension' ? destValue : '',
    });
  } else {
    if (tenant.serverId) {
      const owner = await AsteriskInboundRoute.didOwnerOnServer(tenant.serverId, numberRecord.number, { excludeTenantId: tenant.id });
      if (owner) throw new BadRequestError(`DID ${numberRecord.number} is already routed by another tenant on this server.`);
    }
    await AsteriskInboundRoute.create({
      tenantId: tenant.id,
      did: numberRecord.number,
      cid: '',
      description: description || '',
      destType,
      destValue: destType === 'extension' ? destValue : '',
    });
  }

  return applyAndWarn(tenant.id, { did: numberRecord.number });
}

async function applyAndWarn(tenantId, ctx) {
  try {
    await applyTenantConfig(tenantId);
    return null;
  } catch (applyErr) {
    logger.error({ tenantId, ...ctx, error: applyErr.message }, 'Number route apply failed');
    return `Saved but applying to Asterisk failed: ${applyErr.message}`;
  }
}

/**
 * Numbers list: DB numbers enriched with their backing blank-CID inbound routes. Routes that
 * exist on the tenant but have no number record are imported so both pages stay consistent.
 */
async function buildNumberList(accountId, tenant) {
  let numbers = await PhoneNumber.listByAccount(accountId);

  if (!tenant) {
    return { totalCount: numbers.length, numbers: numbers.map((number) => mapNumber(number)) };
  }

  try {
    const routes = await loadBlankCidRoutes(tenant.id);
    const known = new Set(numbers.map((number) => number.normalizedNumber));
    const missing = routes
      .filter((route) => route.normalizedDid && !known.has(route.normalizedDid))
      .map((route) => ({ number: route.did, type: 'additional' }));

    if (missing.length > 0) {
      const imported = await PhoneNumber.importMissing(accountId, missing);
      if (imported > 0) numbers = await PhoneNumber.listByAccount(accountId);
    }

    const routeByNormalizedDid = new Map();
    for (const route of routes) {
      if (route.normalizedDid && !routeByNormalizedDid.has(route.normalizedDid)) {
        routeByNormalizedDid.set(route.normalizedDid, route);
      }
    }

    return {
      totalCount: numbers.length,
      numbers: numbers.map((number) => mapNumber(number, routeByNormalizedDid.get(number.normalizedNumber) || null)),
    };
  } catch (error) {
    logger.warn({ accountId, error: error.message }, 'Failed to load Asterisk routes for numbers list');
    return { totalCount: numbers.length, numbers: numbers.map((number) => mapNumber(number)) };
  }
}

export class AsteriskNumbersController {
  /** GET /integrations/asterisk/numbers */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const { accountId, tenant } = await resolveTenant(req);
      const result = await buildNumberList(accountId, tenant);
      res.json({ data: result });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/numbers */
  static async create(req, res, next) {
    try {
      ensureConfigured();
      const { accountId, tenant } = await resolveTenant(req);
      const { number, type, siteId, description } = req.body || {};
      const destType = normalizeDestType(req.body?.destType);
      const destValue = String(req.body?.destValue || '').trim();

      if (destType !== 'none' && !tenant) {
        throw new BadRequestError('This account is not connected to an Asterisk tenant, so a destination cannot be assigned.');
      }

      const created = await PhoneNumber.create(accountId, { number, type, siteId });

      let warning = null;
      if (destType !== 'none' && tenant) {
        try {
          warning = await syncNumberRoute(tenant, { numberRecord: created, destType, destValue, description });
        } catch (syncErr) {
          await PhoneNumber.remove(accountId, created.id);
          throw syncErr;
        }
      }

      const route = tenant ? findRouteForNumber(await loadBlankCidRoutes(tenant.id), created) : null;
      res.status(201).json({ data: mapNumber(created, route), ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** PUT /integrations/asterisk/numbers/:id */
  static async update(req, res, next) {
    try {
      ensureConfigured();
      const { accountId, tenant } = await resolveTenant(req);
      const existing = await PhoneNumber.findById(accountId, req.params.id);
      const { number, type, siteId, description } = req.body || {};
      const destType = normalizeDestType(req.body?.destType);
      const destValue = String(req.body?.destValue || '').trim();

      if (destType !== 'none' && !tenant) {
        throw new BadRequestError('This account is not connected to an Asterisk tenant, so a destination cannot be assigned.');
      }

      const updated = await PhoneNumber.update(accountId, req.params.id, { number, type, siteId });

      let warning = null;
      if (tenant) {
        // If the DID changed, tear down the route on the OLD DID first so it isn't orphaned.
        if (existing.normalizedNumber !== updated.normalizedNumber) {
          await syncNumberRoute(tenant, { numberRecord: existing, destType: 'none' });
        }
        warning = await syncNumberRoute(tenant, { numberRecord: updated, destType, destValue, description });
      }

      const route = tenant ? findRouteForNumber(await loadBlankCidRoutes(tenant.id), updated) : null;
      res.json({ data: mapNumber(updated, route), ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/numbers/:id */
  static async remove(req, res, next) {
    try {
      ensureConfigured();
      const { accountId, tenant } = await resolveTenant(req);
      const existing = await PhoneNumber.findById(accountId, req.params.id);

      let warning = null;
      if (tenant) {
        warning = await syncNumberRoute(tenant, { numberRecord: existing, destType: 'none' });
      }
      await PhoneNumber.remove(accountId, req.params.id);

      res.json({ success: true, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }
}
