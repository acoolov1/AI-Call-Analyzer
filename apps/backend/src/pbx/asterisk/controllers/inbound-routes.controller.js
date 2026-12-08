import { AsteriskInboundRoute } from '../routing/inbound-route.model.js';
import { AsteriskExtension } from '../extensions/extension.model.js';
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
    if (!['extension', 'hangup'].includes(destType)) {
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
 * Reject a DID already claimed by ANOTHER tenant on the same box: inbound DIDs merge into the
 * shared `from-system-trunk` context, so two tenants claiming one DID would be ambiguous.
 */
async function guardSharedDid(tenant, did, { excludeId = null } = {}) {
  if (!tenant.serverId) return;
  const owner = await AsteriskInboundRoute.didOwnerOnServer(tenant.serverId, did, { excludeTenantId: tenant.id });
  if (owner) throw new BadRequestError(`DID ${did} is already routed by another tenant on this server.`);
  // Within the tenant, (did, cid) must be unique.
  // Caller passes excludeId on update so the row doesn't clash with itself.
  void excludeId;
}

/**
 * Per-account Asterisk inbound routes (DID -> extension|hangup). Gated by
 * inbound_routes.view|edit|delete. DB is the source of truth; writes regenerate + reload.
 */
export class AsteriskInboundRouteController {
  /** GET /integrations/asterisk/inbound-routes */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const routes = await AsteriskInboundRoute.listByTenant(tenant.id);
      res.json({
        success: true,
        data: { tenant: { id: tenant.id, domain: tenant.domain, tenantIdTag: tenant.tenantIdTag }, routes },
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
      await guardSharedDid(tenant, input.did);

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
      if (input.did !== undefined && input.did !== existing.did) {
        await guardSharedDid(tenant, input.did);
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
