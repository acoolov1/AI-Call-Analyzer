import { AsteriskOutboundRoute } from '../routing/outbound-route.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { applyTenantConfig } from '../apply.service.js';
import { listTenantTrunks } from '../trunks/trunk.service.js';
import { parseCallerIdNumberId } from '../numbers/number.service.js';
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

/** Normalize + validate a route body. `allowedTrunkIds` is the tenant's resolvable trunk set. */
function parseRouteBody(body, allowedTrunkIds, { partial = false } = {}) {
  const b = body || {};
  const out = {};

  if (!partial || b.name !== undefined) {
    const name = String(b.name || '').trim();
    if (!name) throw new BadRequestError('Route name is required.');
    out.name = name;
  }
  if (b.outboundNumberId !== undefined) out.outboundNumberId = b.outboundNumberId || null;

  if (!partial || b.patterns !== undefined) {
    const raw = Array.isArray(b.patterns) ? b.patterns : [];
    const patterns = [];
    for (const p of raw) {
      const matchPattern = String((p && p.matchPattern) || '').trim();
      if (!matchPattern) continue;
      patterns.push({
        prepend: String((p && p.prepend) || '').trim(),
        prefix: String((p && p.prefix) || '').trim(),
        matchPattern,
      });
    }
    if (!patterns.length) throw new BadRequestError('At least one dial pattern is required.');
    out.patterns = patterns;
  }

  if (!partial || b.trunkIds !== undefined) {
    const raw = Array.isArray(b.trunkIds) ? b.trunkIds : [];
    const trunkIds = [];
    for (const id of raw) {
      const trunkId = String(id || '').trim();
      if (!trunkId) continue;
      if (!allowedTrunkIds.has(trunkId)) {
        throw new BadRequestError('One or more selected trunks are not available to this tenant.');
      }
      trunkIds.push(trunkId);
    }
    if (!trunkIds.length) throw new BadRequestError('At least one trunk is required.');
    out.trunkIds = trunkIds;
  }

  return out;
}

async function allowedTrunkIdSet(tenant) {
  const trunks = await listTenantTrunks(tenant);
  return new Set(trunks.map((t) => t.id));
}

/**
 * Per-account Asterisk outbound routes. Gated by outbound_routes.view|edit|delete. DB is the
 * source of truth; every change regenerates + reloads the tenant's routing dialplan.
 */
export class AsteriskOutboundRouteController {
  /** GET /integrations/asterisk/outbound-routes */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const routes = await AsteriskOutboundRoute.listByTenant(tenant.id);
      res.json({
        success: true,
        data: { tenant: { id: tenant.id, domain: tenant.domain, tenantIdTag: tenant.tenantIdTag }, routes },
      });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/outbound-routes */
  static async create(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const allowed = await allowedTrunkIdSet(tenant);
      const input = parseRouteBody(req.body, allowed, { partial: false });
      input.outboundNumberId = await parseCallerIdNumberId(tenant.id, input.outboundNumberId);

      if (await AsteriskOutboundRoute.existsInTenant(tenant.id, input.name)) {
        throw new BadRequestError(`An outbound route named "${input.name}" already exists.`);
      }

      const created = await AsteriskOutboundRoute.create({ tenantId: tenant.id, ...input });
      const warning = await applyAndWarn(tenant.id, { route: input.name });
      res.status(201).json({ success: true, data: created, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** PATCH /integrations/asterisk/outbound-routes/:id */
  static async update(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await AsteriskOutboundRoute.getById(req.params.id);
      if (!existing || existing.tenantId !== tenant.id) throw new NotFoundError('Outbound route');

      const allowed = await allowedTrunkIdSet(tenant);
      const input = parseRouteBody(req.body, allowed, { partial: true });
      if (input.outboundNumberId !== undefined) {
        input.outboundNumberId = await parseCallerIdNumberId(tenant.id, input.outboundNumberId);
      }
      if (input.name && input.name !== existing.name &&
          (await AsteriskOutboundRoute.existsInTenant(tenant.id, input.name))) {
        throw new BadRequestError(`An outbound route named "${input.name}" already exists.`);
      }

      const updated = await AsteriskOutboundRoute.update(existing.id, input);
      const warning = await applyAndWarn(tenant.id, { routeId: existing.id });
      res.json({ success: true, data: updated, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/outbound-routes/:id */
  static async remove(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await AsteriskOutboundRoute.getById(req.params.id);
      if (!existing || existing.tenantId !== tenant.id) throw new NotFoundError('Outbound route');
      await AsteriskOutboundRoute.remove(existing.id);
      const warning = await applyAndWarn(tenant.id, { routeId: existing.id });
      res.json({ success: true, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }
}

/** Apply routing after a write; return a warning string (not throw) if the reload fails. */
async function applyAndWarn(tenantId, ctx) {
  try {
    await applyTenantConfig(tenantId);
    return null;
  } catch (applyErr) {
    logger.error({ tenantId, ...ctx, error: applyErr.message }, 'Outbound route apply failed');
    return `Saved but applying to Asterisk failed: ${applyErr.message}`;
  }
}
