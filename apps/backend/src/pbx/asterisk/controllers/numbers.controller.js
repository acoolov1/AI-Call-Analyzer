import {
  PHONE_NUMBER_TYPES,
  PHONE_NUMBER_TYPE_LABELS,
  isDestinationType,
  isOwnedPhoneNumberType,
  isPhoneNumberType,
  numberFitsExtension,
} from '@wisecall/types/catalog';
import { AsteriskNumber } from '../numbers/number.model.js';
import { callerIdResolver } from '../numbers/caller-id.js';
import { toE164, tryE164 } from '../numbers/phone-number.js';
import { AsteriskExtension } from '../extensions/extension.model.js';
import { AsteriskOutboundRoute } from '../routing/outbound-route.model.js';
import { AsteriskInboundRoute } from '../routing/inbound-route.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { applyTenantConfig } from '../apply.service.js';
import { isAsteriskDbConfigured } from '../db.js';
import { Site } from '../../../core/models/Site.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.ts';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';

/**
 * Per-account phone numbers. Numbers are added here only. Main and Toll-free numbers send
 * calls to any inbound destination; Direct and Fax numbers belong to an extension (a fax
 * extension for Fax). Extensions and outbound routes pick their caller ID from these
 * numbers (see numbers/caller-id.js). Every write regenerates and reloads the tenant's config.
 */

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

async function getTenantNumberOrThrow(tenant, id) {
  const number = await AsteriskNumber.getById(id);
  if (!number || number.tenantId !== tenant.id) throw new NotFoundError('Number');
  return number;
}

async function parseNumberBody(tenant, body) {
  const b = body || {};
  const type = String(b.type || '');
  if (!isPhoneNumberType(type)) {
    throw new BadRequestError(`Type must be one of: ${PHONE_NUMBER_TYPES.map((t) => PHONE_NUMBER_TYPE_LABELS[t]).join(', ')}.`);
  }

  const siteId = await Site.requireInAccount(tenant.accountId, b.siteId);
  if (type === 'main' && !siteId) {
    throw new BadRequestError('Choose the site this Main number belongs to.');
  }

  const destType = b.destType ? String(b.destType) : null;
  if (destType && !isDestinationType(destType)) {
    throw new BadRequestError('Choose a valid destination for incoming calls.');
  }
  if (destType === 'hangup' && isOwnedPhoneNumberType(type)) {
    throw new BadRequestError(`${PHONE_NUMBER_TYPE_LABELS[type]} numbers are assigned to an extension.`);
  }

  const extensionId = destType === 'extension' ? String(b.extensionId || '') : '';
  if (destType === 'extension') {
    const ext = extensionId ? await AsteriskExtension.getById(extensionId) : null;
    if (!ext || ext.tenantId !== tenant.id) {
      throw new BadRequestError('Select one of this account\'s extensions.');
    }
    if (!numberFitsExtension(type, ext.type)) {
      throw new BadRequestError(type === 'fax'
        ? 'Fax numbers can only ring a fax extension.'
        : 'Fax extensions only take Fax numbers.');
    }
  }

  return {
    number: toE164(b.number),
    label: String(b.label || '').trim(),
    siteId,
    type,
    destType,
    extensionId: extensionId || null,
  };
}

/**
 * A number belongs to one tenant, and its DID can't also be claimed by a raw inbound route:
 * both land in the box-wide `from-system-trunk` context. A same-tenant route with a caller
 * ID match is fine (it only catches calls from that caller).
 */
async function guardNumber(tenant, input, existingId = null) {
  const taken = await AsteriskNumber.findByNumber(input.number);
  if (taken && taken.id !== existingId) {
    throw new BadRequestError(taken.tenantId === tenant.id
      ? `${input.number} is already on this account.`
      : `${input.number} belongs to another account.`);
  }

  if (input.type === 'main') {
    const main = await AsteriskNumber.findSiteMain(input.siteId);
    if (main && main.id !== existingId) {
      const site = await Site.findById(input.siteId);
      throw new BadRequestError(`${site.name}'s Main number is ${main.number}. Change its type first.`);
    }
  }

  if (!tenant.serverId) return;
  const routes = (await AsteriskInboundRoute.listOnServer(tenant.serverId))
    .filter((route) => tryE164(route.did) === input.number);
  if (routes.some((route) => route.tenantId !== tenant.id)) {
    throw new BadRequestError(`${input.number} is routed by another account on this server.`);
  }
  if (input.destType && routes.some((route) => !route.cid)) {
    throw new BadRequestError(
      `An inbound route already handles ${input.number}. Delete it on the Inbound Routes page first.`
    );
  }
}

/**
 * Extensions and outbound routes whose outbound caller ID resolves to each number: an
 * extension's own number, else its site's Main; a route's chosen number.
 */
function callerIdUsage(numbers, extensions, routes, primarySiteId) {
  const callerIds = callerIdResolver(numbers, primarySiteId);
  const usage = new Map(numbers.map((n) => [n.id, { extensions: [], routes: [] }]));
  for (const ext of extensions) {
    const number = callerIds.extensionNumber(ext) || callerIds.siteMain(ext);
    usage.get(number?.id)?.extensions.push({ id: ext.id, extension: ext.extension, displayName: ext.displayName || '' });
  }
  for (const route of routes) {
    usage.get(callerIds.routeNumber(route)?.id)?.routes.push({ id: route.id, name: route.name });
  }
  return usage;
}

async function applyAndWarn(tenantId, ctx) {
  try {
    await applyTenantConfig(tenantId);
    return null;
  } catch (applyErr) {
    logger.error({ tenantId, ...ctx, error: applyErr.message }, 'Number apply failed');
    return `Saved but applying to Asterisk failed: ${applyErr.message}`;
  }
}

export class AsteriskNumbersController {
  /** GET /integrations/asterisk/numbers */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const [numbers, extensions, routes, primarySite] = await Promise.all([
        AsteriskNumber.listByTenant(tenant.id),
        AsteriskExtension.listByTenant(tenant.id),
        AsteriskOutboundRoute.listByTenant(tenant.id),
        Site.findPrimaryByAccountId(tenant.accountId),
      ]);
      const usage = callerIdUsage(numbers, extensions, routes, primarySite?.id);
      res.json({
        success: true,
        data: {
          tenant: { id: tenant.id, domain: tenant.domain, tenantIdTag: tenant.tenantIdTag },
          numbers: numbers.map((n) => ({ ...n, callerIdFor: usage.get(n.id) })),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/numbers */
  static async create(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const input = await parseNumberBody(tenant, req.body);
      await guardNumber(tenant, input);

      const created = await AsteriskNumber.create({ tenantId: tenant.id, ...input });
      const warning = await applyAndWarn(tenant.id, { number: created.number });
      res.status(201).json({ success: true, data: created, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** PUT /integrations/asterisk/numbers/:id */
  static async update(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await getTenantNumberOrThrow(tenant, req.params.id);
      const input = await parseNumberBody(tenant, req.body);
      await guardNumber(tenant, input, existing.id);

      if (input.type === 'fax' && existing.type !== 'fax') {
        const [extensions, routes] = await Promise.all([
          AsteriskExtension.listByTenant(tenant.id),
          AsteriskOutboundRoute.listByTenant(tenant.id),
        ]);
        const users = [
          ...extensions.filter((e) => e.outboundNumberId === existing.id).map((e) => `extension ${e.extension}`),
          ...routes.filter((r) => r.outboundNumberId === existing.id).map((r) => `route "${r.name}"`),
        ];
        if (users.length) {
          throw new BadRequestError(
            `${existing.number} is the outbound caller ID of ${users.join(', ')}. Pick another caller ID there first.`
          );
        }
      }

      const updated = await AsteriskNumber.update(existing.id, input);
      const warning = await applyAndWarn(tenant.id, { number: updated.number });
      res.json({ success: true, data: updated, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/numbers/:id */
  static async remove(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await getTenantNumberOrThrow(tenant, req.params.id);
      await AsteriskNumber.remove(existing.id);
      const warning = await applyAndWarn(tenant.id, { number: existing.number });
      res.json({ success: true, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }
}
