import {
  RING_GROUP_CID_PREFIX_PATTERN,
  RING_GROUP_RING_TIME,
  isDestinationType,
  isExtensionDestination,
  isRingGroupStrategy,
} from '@wisecall/types/catalog';
import { AsteriskRingGroup } from '../ring-groups/ring-group.model.js';
import { assertDialNumberFree, requireTenantRingGroup } from '../ring-groups/ring-group.service.js';
import { AsteriskExtension } from '../extensions/extension.model.js';
import { assertExtensionDestination } from '../extensions/extension-destinations.js';
import { AsteriskNumber } from '../numbers/number.model.js';
import { AsteriskInboundRoute } from '../routing/inbound-route.model.js';
import { Site } from '../../../core/models/Site.js';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';
import { ensureConfigured, resolveTenant, applyAndWarn } from './tenant-request.js';

/**
 * Per-account ring groups, gated by ring_groups.view|edit|delete. Every write regenerates and
 * reloads the tenant's config (see ring-groups/ring-group.generator.js).
 */

async function getTenantRingGroupOrThrow(tenant, id) {
  const group = await AsteriskRingGroup.getById(id);
  if (!group || group.tenantId !== tenant.id) throw new NotFoundError('Ring group');
  return group;
}

/** Ordered, de-duplicated member extension ids: the tenant's voice (non-fax) extensions. */
async function parseMemberIds(tenantId, raw) {
  const ids = [...new Set((Array.isArray(raw) ? raw : []).map(String))];
  const extensions = new Map((await AsteriskExtension.listByTenant(tenantId)).map((e) => [e.id, e]));
  for (const id of ids) {
    const ext = extensions.get(id);
    if (!ext) throw new BadRequestError('Members must be this account\'s extensions.');
    if (ext.type === 'fax') throw new BadRequestError(`Extension ${ext.extension} is a fax extension and can't be in a ring group.`);
  }
  return ids;
}

/** Unanswered calls passed from group to group must never come back around to `groupId`. */
async function assertNoLoop(tenantId, groupId, target) {
  if (target.id === groupId) throw new BadRequestError('A ring group can\'t send unanswered calls to itself.');
  if (!groupId) return;
  const groups = new Map((await AsteriskRingGroup.listByTenant(tenantId)).map((g) => [g.id, g]));
  const seen = new Set();
  for (let group = target; group && !seen.has(group.id);
    group = group.noAnswerDestType === 'ring_group' ? groups.get(group.noAnswerRingGroupId) : null) {
    if (group.noAnswerRingGroupId === groupId) {
      throw new BadRequestError(`Unanswered calls would loop back to this group through ring group ${target.name}.`);
    }
    seen.add(group.id);
  }
}

/** Where unanswered calls go: an extension (not fax) or its mailbox, another ring group, or hangup. */
async function parseNoAnswer(tenant, body, groupId) {
  const destType = String(body.noAnswerDestType || 'hangup');
  if (!isDestinationType(destType)) throw new BadRequestError('Choose where unanswered calls go.');

  if (isExtensionDestination(destType)) {
    const ext = body.noAnswerExtensionId ? await AsteriskExtension.getById(String(body.noAnswerExtensionId)) : null;
    assertExtensionDestination(tenant.id, destType, ext);
    if (ext.type === 'fax') throw new BadRequestError('Unanswered calls can\'t go to a fax extension.');
    return { noAnswerDestType: destType, noAnswerExtensionId: ext.id, noAnswerRingGroupId: null };
  }
  if (destType === 'ring_group') {
    const target = await requireTenantRingGroup(tenant.id, body.noAnswerRingGroupId);
    await assertNoLoop(tenant.id, groupId, target);
    return { noAnswerDestType: destType, noAnswerExtensionId: null, noAnswerRingGroupId: target.id };
  }
  return { noAnswerDestType: 'hangup', noAnswerExtensionId: null, noAnswerRingGroupId: null };
}

/** The editable fields (everything but the number). `groupId` is null while creating. */
async function parseRingGroupBody(tenant, body, groupId) {
  const b = body || {};
  const name = String(b.name || '').trim();
  if (!name) throw new BadRequestError('Name is required.');

  if (!isRingGroupStrategy(b.strategy)) throw new BadRequestError('Choose a ring strategy.');

  const ringTime = Number(b.ringTime);
  if (!Number.isInteger(ringTime) || ringTime < RING_GROUP_RING_TIME.min || ringTime > RING_GROUP_RING_TIME.max) {
    throw new BadRequestError(`Ring time must be ${RING_GROUP_RING_TIME.min} to ${RING_GROUP_RING_TIME.max} seconds.`);
  }

  const cidPrefix = String(b.cidPrefix || '').trim();
  if (!RING_GROUP_CID_PREFIX_PATTERN.test(cidPrefix)) {
    throw new BadRequestError('The caller ID prefix can have up to 20 letters, digits, spaces and . : \' & -');
  }

  return {
    name,
    siteId: await Site.requireInAccount(tenant.accountId, b.siteId),
    strategy: b.strategy,
    ringTime,
    cidPrefix,
    skipBusy: b.skipBusy === true,
    memberIds: await parseMemberIds(tenant.id, b.memberIds),
    ...(await parseNoAnswer(tenant, b, groupId)),
  };
}

export class AsteriskRingGroupsController {
  /** GET /integrations/asterisk/ring-groups */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      res.json({ success: true, data: { ringGroups: await AsteriskRingGroup.listByTenant(tenant.id) } });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/ring-groups */
  static async create(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const number = String(req.body?.number || '').trim();
      if (!/^\d+$/.test(number)) throw new BadRequestError('The ring group number must be digits only.');
      await assertDialNumberFree(tenant.id, number);
      const input = await parseRingGroupBody(tenant, req.body, null);

      const created = await AsteriskRingGroup.create({ tenantId: tenant.id, number, ...input });
      const warning = await applyAndWarn(tenant.id, { ringGroup: created.number });
      res.status(201).json({ success: true, data: created, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** PUT /integrations/asterisk/ring-groups/:id (the number is fixed once created) */
  static async update(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await getTenantRingGroupOrThrow(tenant, req.params.id);
      const input = await parseRingGroupBody(tenant, req.body, existing.id);

      const updated = await AsteriskRingGroup.update(existing.id, input);
      const warning = await applyAndWarn(tenant.id, { ringGroup: updated.number });
      res.json({ success: true, data: updated, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/ring-groups/:id */
  static async remove(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const group = await getTenantRingGroupOrThrow(tenant, req.params.id);
      // Calls sent to a deleted group would just drop, so whatever sends them must move first.
      const [numbers, inbound, groups] = await Promise.all([
        AsteriskNumber.listRoutedToRingGroup(group.id),
        AsteriskInboundRoute.listByDestination(tenant.id, ['ring_group'], group.number),
        AsteriskRingGroup.listByNoAnswerRingGroup(group.id),
      ]);
      if (numbers.length || inbound.length || groups.length) {
        const sources = [
          ...numbers.map((number) => number.number),
          ...inbound.map((route) => (route.cid ? `${route.did} (caller ${route.cid})` : route.did)),
          ...groups.map((g) => `ring group ${g.name} (unanswered calls)`),
        ];
        throw new BadRequestError(
          `Ring group ${group.name} still receives calls from ${sources.join(', ')}. ` +
          'Send those calls somewhere else in Numbers, Inbound Routes or Ring Groups, then delete the group.'
        );
      }
      await AsteriskRingGroup.remove(group.id);
      const warning = await applyAndWarn(tenant.id, { ringGroup: group.number });
      res.json({ success: true, ...(warning ? { warning } : {}) });
    } catch (error) {
      next(error);
    }
  }
}
