import { isDestinationType } from '@wisecall/types/catalog';
import { AsteriskInboundRoute } from '../routing/inbound-route.model.js';
import { AsteriskExtension } from '../extensions/extension.model.js';
import { AsteriskNumber } from '../numbers/number.model.js';
import { tryE164 } from '../numbers/phone-number.js';
import { numberInboundRoutes } from '../numbers/number-routes.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { applyTenantConfig } from '../apply.service.js';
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

function parseInboundBody(body, { partial = false } = {}) {
  const b = body || {};
  const out = {};

  if (!partial || b.did !== undefined) {
    const did = String(b.did || '').trim().replace(/[\s,]+/g, '');
    if (!did) throw new BadRequestError('A DID number is required.');
    out.did = did;
  }
  if (b.cid !== undefined) out.cid = String(b.cid || '').trim().replace(/[\s,]+/g, '');
  if (b.description !== undefined) out.description = String(b.description || '').trim();

  if (!partial || b.destType !== undefined) {
    const destType = String(b.destType || 'extension').trim().toLowerCase();
    if (!isDestinationType(destType)) {
      throw new BadRequestError('Destination must be an extension or hangup.');
    }
    out.destType = destType;
  }
  if (b.destValue !== undefined) out.destValue = String(b.destValue || '').trim();

  return out;
}

/** Validate an 'extension' destination points at one of the tenant's extensions. */
async function validateDestination(tenantId, destType, destValue) {
  if (destType !== 'extension') return;
  const ext = String(destValue || '').trim();
  if (!ext) throw new BadRequestError('Select a destination extension.');
  if (!(await AsteriskExtension.existsInTenant(tenantId, ext))) {
    throw new BadRequestError(`Extension ${ext} does not exist for this tenant.`);
  }
}

/**
 * Reject a DID claimed elsewhere: by another tenant on the same box (inbound DIDs merge into
 * the shared `from-system-trunk` context), by another account's number, or by one of this
 * account's numbers that already rings an extension (unless the route only matches a caller).
 */
async function guardDid(tenant, did, cid) {
  if (tenant.serverId) {
    const owner = await AsteriskInboundRoute.didOwnerOnServer(tenant.serverId, did, { excludeTenantId: tenant.id });
    if (owner) throw new BadRequestError(`DID ${did} is already routed by another tenant on this server.`);
  }
  const e164 = tryE164(did);
  const number = e164 ? await AsteriskNumber.findByNumber(e164) : null;
  if (!number) return;
  if (number.tenantId !== tenant.id) throw new BadRequestError(`DID ${did} belongs to another account.`);
  if (number.destType && !cid) {
    throw new BadRequestError(`DID ${did} is already routed on the Numbers page.`);
  }
}

/**
 * Per-account Asterisk inbound routes (DID -> extension|hangup). Gated by
 * inbound_routes.view|edit|delete. DB is the source of truth; writes regenerate + reload.
 * The list also returns the routes the account's numbers create (read-only here; they are
 * managed on the Numbers page).
 */
export class AsteriskInboundRouteController {
  /** GET /integrations/asterisk/inbound-routes */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const [routes, numbers, extensions] = await Promise.all([
        AsteriskInboundRoute.listByTenant(tenant.id),
        AsteriskNumber.listByTenant(tenant.id),
        AsteriskExtension.listByTenant(tenant.id),
      ]);
      res.json({
        success: true,
        data: {
          tenant: { id: tenant.id, domain: tenant.domain, tenantIdTag: tenant.tenantIdTag },
          routes,
          numberRoutes: numberInboundRoutes(numbers, extensions),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/inbound-routes */
  static async create(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const input = parseInboundBody(req.body, { partial: false });
      await validateDestination(tenant.id, input.destType, input.destValue);

      if (await AsteriskInboundRoute.existsInTenant(tenant.id, input.did, input.cid || '')) {
        throw new BadRequestError(`An inbound route for DID ${input.did}${input.cid ? '/' + input.cid : ''} already exists.`);
      }
      await guardDid(tenant, input.did, input.cid || '');

      const created = await AsteriskInboundRoute.create({ tenantId: tenant.id, ...input });
      const warning = await applyAndWarn(tenant.id, { did: input.did });
      res.status(201).json({ success: true, data: created, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** PATCH /integrations/asterisk/inbound-routes/:id */
  static async update(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await AsteriskInboundRoute.getById(req.params.id);
      if (!existing || existing.tenantId !== tenant.id) throw new NotFoundError('Inbound route');

      const input = parseInboundBody(req.body, { partial: true });
      const effDestType = input.destType ?? existing.destType;
      const effDestValue = input.destValue ?? existing.destValue;
      await validateDestination(tenant.id, effDestType, effDestValue);

      const effDid = input.did ?? existing.did;
      const effCid = input.cid ?? existing.cid;
      if ((input.did !== undefined || input.cid !== undefined) &&
          (await AsteriskInboundRoute.existsInTenant(tenant.id, effDid, effCid, { excludeId: existing.id }))) {
        throw new BadRequestError(`An inbound route for DID ${effDid}${effCid ? '/' + effCid : ''} already exists.`);
      }
      if (effDid !== existing.did || effCid !== existing.cid) {
        await guardDid(tenant, effDid, effCid);
      }

      const updated = await AsteriskInboundRoute.update(existing.id, input);
      const warning = await applyAndWarn(tenant.id, { did: effDid });
      res.json({ success: true, data: updated, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/inbound-routes/:id */
  static async remove(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await AsteriskInboundRoute.getById(req.params.id);
      if (!existing || existing.tenantId !== tenant.id) throw new NotFoundError('Inbound route');
      await AsteriskInboundRoute.remove(existing.id);
      const warning = await applyAndWarn(tenant.id, { did: existing.did });
      res.json({ success: true, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }
}

async function applyAndWarn(tenantId, ctx) {
  try {
    await applyTenantConfig(tenantId);
    return null;
  } catch (applyErr) {
    logger.error({ tenantId, ...ctx, error: applyErr.message }, 'Inbound route apply failed');
    return `Saved but applying to Asterisk failed: ${applyErr.message}`;
  }
}
