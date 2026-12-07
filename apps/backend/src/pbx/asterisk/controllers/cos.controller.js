import { AsteriskCos } from '../routing/cos.model.js';
import { AsteriskOutboundRoute } from '../routing/outbound-route.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { applyRouting } from '../routing/route.service.js';
import { applyExtensions } from '../extensions/extension.service.js';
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

/** Validate route ids all belong to the tenant; returns the de-duplicated ordered list. */
async function sanitizeRouteIds(tenantId, rawRouteIds) {
  const raw = Array.isArray(rawRouteIds) ? rawRouteIds : [];
  if (!raw.length) return [];
  const routes = await AsteriskOutboundRoute.listByTenant(tenantId);
  const valid = new Set(routes.map((r) => r.id));
  const out = [];
  const seen = new Set();
  for (const id of raw) {
    const routeId = String(id || '').trim();
    if (!routeId || seen.has(routeId)) continue;
    if (!valid.has(routeId)) throw new BadRequestError('One or more routes do not belong to this tenant.');
    seen.add(routeId);
    out.push(routeId);
  }
  return out;
}

/**
 * Per-account Classes of Service (VitalPBX-style outbound permissions). Gated by
 * class_of_service.view|edit|delete. DB is the source of truth; writes regenerate + reload
 * the routing dialplan (the per-class include contexts).
 */
export class AsteriskCosController {
  /** GET /integrations/asterisk/class-of-service */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      await AsteriskCos.ensureDefault(tenant.id);
      const classes = await AsteriskCos.listByTenant(tenant.id);
      res.json({
        success: true,
        data: { tenant: { id: tenant.id, domain: tenant.domain, tenantIdTag: tenant.tenantIdTag }, classes },
      });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/class-of-service */
  static async create(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const name = String((req.body || {}).name || '').trim();
      if (!name) throw new BadRequestError('Class name is required.');
      const routeIds = await sanitizeRouteIds(tenant.id, (req.body || {}).routeIds);

      const created = await AsteriskCos.create({ tenantId: tenant.id, name, routeIds });
      const warning = await applyAndWarn(tenant.id, { cos: name });
      res.status(201).json({ success: true, data: created, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** PATCH /integrations/asterisk/class-of-service/:id */
  static async update(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await AsteriskCos.getById(req.params.id);
      if (!existing || existing.tenantId !== tenant.id) throw new NotFoundError('Class of Service');

      const b = req.body || {};
      const input = {};
      if (b.name !== undefined) {
        const name = String(b.name || '').trim();
        if (!name) throw new BadRequestError('Class name is required.');
        input.name = name;
      }
      // Default-class membership is implicit (all routes) and cannot be edited.
      if (b.routeIds !== undefined && !existing.isDefault) {
        input.routeIds = await sanitizeRouteIds(tenant.id, b.routeIds);
      }

      const updated = await AsteriskCos.update(existing.id, input);
      // Renaming a custom class changes its slug (= its context name), so any endpoints on it
      // must be re-pointed; regenerate extensions too in that case.
      const slugChanged = Boolean(updated && updated.slug !== existing.slug);
      const warning = await applyAndWarn(tenant.id, { cosId: existing.id }, { alsoExtensions: slugChanged });
      res.json({ success: true, data: updated, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/class-of-service/:id */
  static async remove(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await AsteriskCos.getById(req.params.id);
      if (!existing || existing.tenantId !== tenant.id) throw new NotFoundError('Class of Service');
      if (existing.isDefault) throw new BadRequestError('The default class of service cannot be deleted.');

      await AsteriskCos.remove(existing.id);
      // Extensions on this class fall back to the default (cos_id -> NULL via FK); regenerate
      // routing (drops the class context) AND extensions (re-points those endpoints).
      const warning = await applyAndWarn(tenant.id, { cosId: existing.id }, { alsoExtensions: true });
      res.json({ success: true, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }
}

async function applyAndWarn(tenantId, ctx, { alsoExtensions = false } = {}) {
  try {
    await applyRouting(tenantId);
    if (alsoExtensions) await applyExtensions(tenantId);
    return null;
  } catch (applyErr) {
    logger.error({ tenantId, ...ctx, error: applyErr.message }, 'Class of Service apply failed');
    return `Saved but applying to Asterisk failed: ${applyErr.message}`;
  }
}
