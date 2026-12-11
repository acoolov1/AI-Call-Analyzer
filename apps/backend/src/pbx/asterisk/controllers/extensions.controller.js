import {
  EXTENSION_TYPES,
  EXTENSION_TYPE_LABELS,
  isExtensionType,
  extensionTypePermissionKey,
  numberFitsExtension,
} from '@wisecall/types/catalog';
import { AsteriskExtension } from '../extensions/extension.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { AsteriskCos } from '../routing/cos.model.js';
import { AsteriskInboundRoute } from '../routing/inbound-route.model.js';
import { AsteriskNumber } from '../numbers/number.model.js';
import { parseCallerIdNumberId, parseOwnedNumberId } from '../numbers/number.service.js';
import { getExtensionStatuses } from '../extensions/extension.service.js';
import { applyTenantConfig } from '../apply.service.js';
import { enableWebphone, disableWebphone, buildWebphoneCredentials, getGlobalWebphoneConfig } from '../webphone/webphone.service.js';
import { isAsteriskDbConfigured } from '../db.js';
import { query } from '../../../config/database.ts';
import { UserAccountMembership } from '../../../core/models/UserAccountMembership.js';
import { Site } from '../../../core/models/Site.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.ts';
import { generateStrongPassword } from '../../../utils/crypto.ts';
import { BadRequestError, NotFoundError, ForbiddenError } from '../../../utils/errors.ts';
import { hasPermission, requirePermission } from '../../../utils/require-permission.ts';
import { logger } from '../../../utils/logger.ts';

const INVALID_TYPE_MESSAGE = `Type must be one of: ${EXTENSION_TYPES.map((t) => EXTENSION_TYPE_LABELS[t]).join(', ')}.`;

function normalizeExtensionType(type) {
  return isExtensionType(type) ? type : 'user';
}

/**
 * Validate an optional Class of Service id against a tenant. Returns the id if it belongs to
 * the tenant, or null (= use the tenant's default class at generation time). Rejects a
 * malformed or cross-tenant id so an extension can't be pinned to another tenant's class.
 */
async function resolveCosId(tenantId, rawCosId) {
  const cosId = String(rawCosId || '').trim();
  if (!cosId) return null;
  if (!/^[0-9a-f-]{36}$/i.test(cosId)) throw new BadRequestError('cosId must be a valid class id.');
  const cos = await AsteriskCos.getById(cosId);
  if (!cos || cos.tenantId !== tenantId) throw new BadRequestError('Class of Service not found for this tenant.');
  return cos.id;
}

/** The webphone belongs to the extension's assigned user, so only user extensions get one. */
function ensureWebphoneAllowed(ext) {
  if (ext.type !== 'user') throw new BadRequestError('Webphone is only available on user extensions.');
}

/**
 * Stamp each SIP device with the hardware phone bound to it (if any), for the read-only
 * link badge in the extensions modal. The link lives in the asterisk schema
 * (device_extensions.asterisk_device_username -> hardware_devices); the Asterisk model stays pure, so
 * this cross-domain join is composed here. One lightweight query per list, scoped by account.
 */
async function attachLinkedHardware(accountId, extensions) {
  if (!accountId || !extensions.length) return;
  const links = await query(
    `SELECT de.asterisk_device_username AS username, d.label, d.model, d.type
       FROM device_extensions de
       JOIN asterisk.hardware_devices d ON d.id = de.device_id
      WHERE de.account_id = $1 AND de.asterisk_device_username IS NOT NULL`,
    [accountId]
  );
  const byUsername = new Map(
    links.rows.map((r) => [r.username, { label: r.label || '', model: r.model || null, type: r.type }])
  );
  for (const ext of extensions) {
    for (const d of ext.devices || []) {
      d.linkedHardware = byUsername.get(d.sipUsername) || null;
    }
  }
}

/** Throw unless the caller may perform `action` on an extension of `type`. */
async function requireExtensionTypePermission(req, type, action) {
  const allowed = await hasPermission(req, extensionTypePermissionKey(type, action));
  if (!allowed) {
    throw new ForbiddenError('You do not have permission to perform this action for this extension type');
  }
}

/** Build the phone-registration connection block for a tenant (shown in the UI). */
async function buildConnectionInfo(tenant) {
  const server = await AsteriskServer.getById(tenant.serverId);
  const host = server?.sshHost || server?.baseDomain || tenant.domain;
  return {
    sipDomain: tenant.domain,
    host,
    wssUrl: `wss://${host}:8089/ws`,
    // Standard SIP ports. UDP and plain TCP share 5060; TLS uses 5061; WSS (WebRTC)
    // is served by the HTTP TLS listener on 8089. A box provisioned with custom ports
    // would surface them here (sourced from the server record) in the future.
    transports: { udp: 5060, tcp: 5060, tls: 5061, wss: 8089 },
  };
}

function ensureConfigured() {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError(
      'The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.'
    );
  }
}

/**
 * Next numbered device username for an extension (VitalPBX style): the base device is
 * "<tag>-<ext>", the webphone is "<tag>-<ext>-wp", and additional SIP devices are
 * "<tag>-<ext>-1", "-2", ... This scans existing devices and returns the next free index.
 */
function nextDeviceUsername(baseUsername, devices) {
  const esc = baseUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${esc}-(\\d+)$`);
  let max = 0;
  for (const d of devices || []) {
    const m = re.exec(d.sipUsername);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${baseUsername}-${max + 1}`;
}

/** Resolve the current account's active Asterisk tenant, or throw a clear error. */
async function resolveTenant(req) {
  const accountId = await resolveTargetAccountId(req);
  if (!accountId) throw new BadRequestError('No account context available');
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  if (!tenant) {
    throw new BadRequestError('This account is not connected to an Asterisk tenant.');
  }
  return tenant;
}

/**
 * The user an extension is assigned to, from the request body: null to leave it unassigned,
 * otherwise a member of the tenant's account.
 */
async function parseAssignedUserId(raw, tenant) {
  const userId = String(raw || '').trim() || null;
  if (!userId) return null;
  if (!/^[0-9a-f-]{36}$/i.test(userId)) {
    throw new BadRequestError('assignedUserId must be a valid user id.');
  }
  await UserAccountMembership.requireByUserAndAccount(userId, tenant.accountId);
  return userId;
}

/** A person has at most one extension in each tenant (uq_asterisk_extensions_tenant_assigned_user). */
function assignedUserConflict(error) {
  return error?.code === '23505' && String(error?.constraint || '').includes('assigned_user')
    ? new BadRequestError('That user already has an extension in this account.')
    : null;
}

/**
 * Load an extension scoped to the tenant AND enforce the per-type permission for `action`
 * (scoped-extension-or-throw pattern). Throws NotFound when the
 * extension doesn't belong to the tenant and Forbidden when the caller lacks the per-type
 * permission. `requireDevice` ensures a primary device exists (for secret/device flows).
 */
async function getScopedExtensionOrThrow(req, tenant, id, action, { requireDevice = false } = {}) {
  const ext = await AsteriskExtension.getById(id);
  if (!ext || ext.tenantId !== tenant.id) throw new NotFoundError('Extension');
  if (requireDevice && !ext.device) throw new NotFoundError('Extension');
  await requireExtensionTypePermission(req, ext.type, action);
  return ext;
}

/**
 * Per-account Asterisk extensions. Gated by extensions.* plus the per-type keys. Operates on
 * the account's active tenant; DB is the source of truth and every change regenerates +
 * reloads the tenant's PJSIP/dialplan on the server.
 */
export class AsteriskExtensionController {
  /** GET /integrations/asterisk/extensions */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.view');
      const tenant = await resolveTenant(req);
      const all = await AsteriskExtension.listByTenant(tenant.id);
      // Per-type visibility: only return extension types the caller can view.
      const extensions = [];
      for (const ext of all) {
        if (await hasPermission(req, extensionTypePermissionKey(ext.type, 'view'))) {
          extensions.push(ext);
        }
      }
      await attachLinkedHardware(tenant.accountId, extensions);
      const connection = await buildConnectionInfo(tenant);
      res.json({
        success: true,
        data: {
          tenant: { id: tenant.id, domain: tenant.domain, tenantIdTag: tenant.tenantIdTag, connection },
          extensions,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /** GET /integrations/asterisk/extensions/status — live registration map (over AMI). */
  static async status(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.view');
      const tenant = await resolveTenant(req);
      const statuses = await getExtensionStatuses(tenant);
      res.json({ success: true, data: statuses });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/extensions */
  static async create(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const b = req.body || {};

      // Extension type gates both grouping and the per-type permission.
      const type = normalizeExtensionType(String(b.type || 'user'));
      if (b.type && !isExtensionType(String(b.type))) {
        throw new BadRequestError(INVALID_TYPE_MESSAGE);
      }
      await requireExtensionTypePermission(req, type, 'edit');

      // Assigned user (loose ref to a core app user) only applies to 'user'-type extensions;
      // shared types (room/department/common_area) are never assigned to a single user.
      const assignedUserId = type === 'user' ? await parseAssignedUserId(b.assignedUserId, tenant) : null;

      const extension = String(b.extension || '').trim();
      if (!/^\d{3,6}$/.test(extension)) {
        throw new BadRequestError('Extension must be 3 to 6 digits.');
      }
      if (await AsteriskExtension.existsInTenant(tenant.id, extension)) {
        throw new BadRequestError(`Extension ${extension} already exists for this tenant.`);
      }

      // Enforce the tenant's max_extensions limit when configured.
      const maxExt = Number(tenant.limits?.max_extensions) || 0;
      if (maxExt > 0 && (await AsteriskExtension.countByTenant(tenant.id)) >= maxExt) {
        throw new BadRequestError(`Tenant extension limit (${maxExt}) reached.`);
      }

      // Voicemail: when enabled, a numeric PIN is required (lands in voicemail.conf). A fax
      // machine has no mailbox: voicemail would answer fax calls it didn't pick up.
      const voicemailEnabled = type !== 'fax' && Boolean(b.voicemailEnabled);
      const voicemailPin = String(b.voicemailPin || '').trim();
      if (voicemailEnabled && !/^\d{3,10}$/.test(voicemailPin)) {
        throw new BadRequestError('Voicemail PIN must be 3 to 10 digits when voicemail is enabled.');
      }

      // Transport: per-extension choice of udp/tcp/tls, or '' = Auto
      // (Asterisk honors whatever the device registered with). WebRTC endpoints always
      // use wss regardless, so transport is irrelevant for a browser-only extension.
      const transport = String(b.transport || '').trim().toLowerCase();
      if (transport && !['udp', 'tcp', 'tls'].includes(transport)) {
        throw new BadRequestError('Transport must be one of: udp, tcp, tls (or empty for Auto).');
      }

      // Registration identity is globally unique: <tag>-<extension> (e.g. t1003-1000).
      const sipUsername = `${tenant.tenantIdTag}-${extension}`;
      const sipSecret = b.sipSecret && String(b.sipSecret).length >= 10
        ? String(b.sipSecret)
        : generateStrongPassword(28);

      // Class of Service (optional): must be one of the tenant's classes; null = default.
      const cosId = await resolveCosId(tenant.id, b.cosId);
      // User extensions are at their assigned user's site; other types store their own.
      const siteId = type === 'user' ? null : await Site.requireInAccount(tenant.accountId, b.siteId);
      const outboundNumberId = await parseCallerIdNumberId(tenant.id, b.outboundNumberId);
      const assignedNumberId = await parseOwnedNumberId(tenant.id, b.assignedNumberId, { id: null, type });

      let created = await AsteriskExtension.create({
        tenantId: tenant.id,
        extension,
        type,
        assignedUserId,
        displayName: b.displayName || '',
        email: b.email || null,
        siteId,
        outboundNumberId,
        voicemailEnabled,
        voicemailPin: voicemailEnabled ? voicemailPin : null,
        cosId,
        sipUsername,
        sipSecret,
        webrtc: b.webrtc !== undefined ? Boolean(b.webrtc) : true,
        maxContacts: b.maxContacts,
        codecs: b.codecs,
        transport: transport || null,
      });
      if (assignedNumberId) {
        await AsteriskNumber.setOwnedNumber(created.id, assignedNumberId);
        created = await AsteriskExtension.getById(created.id);
      }

      // Push config + reload. If this fails, surface it but keep the DB row (it can be
      // re-applied); report the apply error so the operator knows registration won't work.
      try {
        await applyTenantConfig(tenant.id);
      } catch (applyErr) {
        logger.error({ tenantId: tenant.id, extension, error: applyErr.message }, 'Extension apply failed');
        return res.status(201).json({
          success: true,
          data: created,
          warning: `Extension saved but applying to Asterisk failed: ${applyErr.message}`,
        });
      }

      logger.info({ tenantId: tenant.id, extension, sipUsername }, 'Asterisk extension created');
      res.status(201).json({ success: true, data: created });
    } catch (error) {
      next(assignedUserConflict(error) ?? error);
    }
  }

  /**
   * PATCH /integrations/asterisk/extensions/:id — edit an extension.
   * Editable: type, assignedUserId, displayName, email, siteId, outboundNumberId, assignedNumberId, voicemail(+pin),
   * transport + password (primary device). Changing `type` requires per-type edit on BOTH
   * the old and new type. Re-applies to Asterisk only when a field that affects generated
   * config (display/voicemail/transport/password/site, or the assigned user, whose site the
   * extension is at) changed; pure UI metadata (type) does not reload.
   */
  static async update(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const ext = await getScopedExtensionOrThrow(req, tenant, req.params.id, 'edit');
      const b = req.body || {};
      const patch = {};

      if (b.type !== undefined) {
        const newType = normalizeExtensionType(String(b.type));
        if (!isExtensionType(String(b.type))) {
          throw new BadRequestError(INVALID_TYPE_MESSAGE);
        }
        if (newType !== ext.type) await requireExtensionTypePermission(req, newType, 'edit');
        patch.type = newType;
        // Assigned user only makes sense for 'user'; clear it when leaving that type.
        if (newType !== 'user') patch.assignedUserId = null;
      }

      // Assigned user (user-type only). Honour an explicit change on the current/new type.
      const effectiveType = patch.type || ext.type;
      if (b.assignedUserId !== undefined && effectiveType === 'user') {
        patch.assignedUserId = await parseAssignedUserId(b.assignedUserId, tenant);
      }

      if (b.displayName !== undefined) patch.displayName = String(b.displayName || '');
      if (b.email !== undefined) patch.email = String(b.email || '') || null;
      // User extensions are at their assigned user's site; other types store their own.
      if (effectiveType !== 'user') {
        if (b.siteId !== undefined) patch.siteId = await Site.requireInAccount(tenant.accountId, b.siteId);
      } else if (ext.type !== 'user') {
        patch.siteId = null;
      }
      const assignedUserChanged = 'assignedUserId' in patch && patch.assignedUserId !== ext.assignedUserId;
      if (b.outboundNumberId !== undefined) patch.outboundNumberId = await parseCallerIdNumberId(tenant.id, b.outboundNumberId);
      const assignedNumberId = b.assignedNumberId !== undefined
        ? await parseOwnedNumberId(tenant.id, b.assignedNumberId, { id: ext.id, type: effectiveType })
        : ext.assignedNumberId;
      const assignedNumberChanged = assignedNumberId !== ext.assignedNumberId;
      if (effectiveType !== ext.type) {
        const kept = (await AsteriskNumber.listRoutedTo(ext.id))
          .filter((n) => n.id !== ext.assignedNumberId || !assignedNumberChanged);
        const misfits = kept.filter((n) => !numberFitsExtension(n.type, effectiveType));
        if (misfits.length) {
          throw new BadRequestError(
            `${misfits.map((n) => n.number).join(', ')} can't ring a ${effectiveType === 'fax' ? 'fax' : 'non-fax'} ` +
            'extension. Point those numbers somewhere else first.'
          );
        }
      }
      if (b.cosId !== undefined) patch.cosId = await resolveCosId(tenant.id, b.cosId);

      if (b.voicemailEnabled !== undefined) {
        patch.voicemailEnabled = Boolean(b.voicemailEnabled);
        if (patch.voicemailEnabled) {
          const pin = String(b.voicemailPin || '').trim();
          if (pin) {
            if (!/^\d{3,10}$/.test(pin)) {
              throw new BadRequestError('Voicemail PIN must be 3 to 10 digits.');
            }
            patch.voicemailPin = pin;
          }
        } else {
          patch.voicemailPin = null;
        }
      } else if (b.voicemailPin !== undefined) {
        const pin = String(b.voicemailPin || '').trim();
        if (pin && !/^\d{3,10}$/.test(pin)) {
          throw new BadRequestError('Voicemail PIN must be 3 to 10 digits.');
        }
        patch.voicemailPin = pin || null;
      }
      if (effectiveType === 'fax' && (ext.voicemailEnabled || patch.voicemailEnabled)) {
        patch.voicemailEnabled = false;
        patch.voicemailPin = null;
      }

      if (b.transport !== undefined) {
        const transport = String(b.transport || '').trim().toLowerCase();
        if (transport && !['udp', 'tcp', 'tls'].includes(transport)) {
          throw new BadRequestError('Transport must be one of: udp, tcp, tls (or empty for Auto).');
        }
        patch.transport = transport || null;
      }

      // Optional: set a specific SIP password on the PRIMARY device.
      const newSecret = b.sipSecret && String(b.sipSecret).length >= 10 ? String(b.sipSecret) : null;

      let updated = await AsteriskExtension.update(ext.id, patch);
      if (newSecret) await AsteriskExtension.setSecret(ext.id, newSecret);
      if (assignedNumberChanged) {
        await AsteriskNumber.setOwnedNumber(ext.id, assignedNumberId);
        updated = await AsteriskExtension.getById(ext.id);
      }
      // Leaving the 'user' type drops the webphone device along with the assigned user.
      const webphoneRemoved = patch.type !== undefined && patch.type !== 'user'
        ? await AsteriskExtension.removeWebphoneDevice(ext.id)
        : false;

      // Only reload Asterisk when the change affects generated config.
      const needsApply = Boolean(newSecret) || webphoneRemoved || assignedNumberChanged || assignedUserChanged ||
        ['displayName', 'email', 'siteId', 'outboundNumberId', 'voicemailEnabled', 'voicemailPin', 'transport', 'cosId']
          .some((k) => k in patch);
      if (needsApply) {
        try {
          await applyTenantConfig(tenant.id);
        } catch (applyErr) {
          logger.error({ tenantId: tenant.id, extId: ext.id, error: applyErr.message }, 'Update apply failed');
          return res.json({
            success: true,
            data: updated,
            warning: `Extension updated but applying to Asterisk failed: ${applyErr.message}`,
          });
        }
      }

      logger.info({ tenantId: tenant.id, extId: ext.id }, 'Asterisk extension updated');
      res.json({ success: true, data: updated });
    } catch (error) {
      next(assignedUserConflict(error) ?? error);
    }
  }

  /** GET /integrations/asterisk/extensions/:id/secret — reveal decrypted SIP secret. */
  static async secret(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.getByIdInternal(req.params.id);
      if (!ext || ext.tenantId !== tenant.id || !ext.device) throw new NotFoundError('Extension');
      await requireExtensionTypePermission(req, ext.type, 'edit');
      res.json({
        success: true,
        data: { sipUsername: ext.device.sipUsername, sipSecret: ext.device.sipSecret },
      });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/extensions/:id/regenerate-secret — new secret + re-apply. */
  static async regenerateSecret(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.getById(req.params.id);
      if (!ext || ext.tenantId !== tenant.id || !ext.device) throw new NotFoundError('Extension');
      await requireExtensionTypePermission(req, ext.type, 'edit');
      const newSecret = generateStrongPassword(28);
      await AsteriskExtension.setSecret(ext.id, newSecret);
      try {
        await applyTenantConfig(tenant.id);
      } catch (applyErr) {
        logger.error({ tenantId: tenant.id, extId: ext.id, error: applyErr.message }, 'Regenerate apply failed');
        return res.json({
          success: true,
          data: { sipUsername: ext.device.sipUsername, sipSecret: newSecret },
          warning: `Secret updated but applying to Asterisk failed: ${applyErr.message}`,
        });
      }
      res.json({ success: true, data: { sipUsername: ext.device.sipUsername, sipSecret: newSecret } });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /integrations/asterisk/extensions/:id/devices — add an additional SIP device
   * (VitalPBX multi-device model). Auto-generates "<tag>-<ext>-<n>" + a strong secret
   * (optional custom via body.sipSecret). Each device is its own AOR (max_contacts=1) and
   * inherits the extension's codec set; transport is per-device (udp/tcp/tls or Auto).
   */
  static async addDevice(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.getById(req.params.id);
      if (!ext || ext.tenantId !== tenant.id || !ext.device) throw new NotFoundError('Extension');
      await requireExtensionTypePermission(req, ext.type, 'edit');
      const b = req.body || {};

      const transport = String(b.transport || '').trim().toLowerCase();
      if (transport && !['udp', 'tcp', 'tls'].includes(transport)) {
        throw new BadRequestError('Transport must be one of: udp, tcp, tls (or empty for Auto).');
      }

      // Mint off the canonical base "<tag>-<ext>" (never off the picked primary device) so
      // extra devices are always "<tag>-<ext>-1", "-2", … and can't nest ("-1-1").
      const sipUsername = nextDeviceUsername(`${tenant.tenantIdTag}-${ext.extension}`, ext.devices);
      const sipSecret = b.sipSecret && String(b.sipSecret).length >= 10
        ? String(b.sipSecret)
        : generateStrongPassword(28);
      const label = String(b.label || '').trim().slice(0, 60) || sipUsername;

      await AsteriskExtension.addDevice({
        tenantId: tenant.id,
        extensionId: ext.id,
        sipUsername,
        sipSecret,
        webrtc: false, // a SIP device (desk/mobile); the WebRTC webphone has its own flow
        transport: transport || null,
        codecs: ext.device.codecs, // inherit the extension's codec set
        maxContacts: 1,
        label,
        ring: b.ring !== undefined ? Boolean(b.ring) : true,
      });

      try {
        await applyTenantConfig(tenant.id);
      } catch (applyErr) {
        logger.error({ tenantId: tenant.id, extId: ext.id, sipUsername, error: applyErr.message }, 'Add device apply failed');
        return res.status(201).json({
          success: true,
          data: { sipUsername },
          warning: `Device saved but applying to Asterisk failed: ${applyErr.message}`,
        });
      }

      logger.info({ tenantId: tenant.id, extId: ext.id, sipUsername }, 'Asterisk device added');
      res.status(201).json({ success: true, data: { sipUsername } });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/extensions/:id/devices/:deviceId — remove a device. */
  static async removeDevice(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.getById(req.params.id);
      if (!ext || ext.tenantId !== tenant.id || !ext.device) throw new NotFoundError('Extension');
      await requireExtensionTypePermission(req, ext.type, 'edit');
      const device = await AsteriskExtension.getDeviceById(req.params.deviceId);
      if (!device || device.tenantId !== tenant.id || device.extensionId !== ext.id) throw new NotFoundError('Device');
      if (device.sipUsername === ext.device.sipUsername) {
        throw new BadRequestError('Cannot remove the primary device. Delete the extension instead.');
      }
      await AsteriskExtension.removeDevice(device.id);
      await applyTenantConfig(tenant.id);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  /** GET /integrations/asterisk/extensions/:id/devices/:deviceId/secret — reveal one device. */
  static async deviceSecret(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.getById(req.params.id);
      if (!ext || ext.tenantId !== tenant.id) throw new NotFoundError('Extension');
      await requireExtensionTypePermission(req, ext.type, 'edit');
      const device = await AsteriskExtension.getDeviceById(req.params.deviceId, { internal: true });
      if (!device || device.tenantId !== tenant.id || device.extensionId !== ext.id) throw new NotFoundError('Device');
      res.json({ success: true, data: { sipUsername: device.sipUsername, sipSecret: device.sipSecret } });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/extensions/:id/devices/:deviceId/regenerate-secret. */
  static async regenerateDeviceSecret(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.getById(req.params.id);
      if (!ext || ext.tenantId !== tenant.id) throw new NotFoundError('Extension');
      await requireExtensionTypePermission(req, ext.type, 'edit');
      const device = await AsteriskExtension.getDeviceById(req.params.deviceId);
      if (!device || device.tenantId !== tenant.id || device.extensionId !== ext.id) throw new NotFoundError('Device');
      const newSecret = generateStrongPassword(28);
      await AsteriskExtension.setDeviceSecret(device.id, newSecret);
      try {
        await applyTenantConfig(tenant.id);
      } catch (applyErr) {
        logger.error({ tenantId: tenant.id, deviceId: device.id, error: applyErr.message }, 'Regenerate device apply failed');
        return res.json({
          success: true,
          data: { sipUsername: device.sipUsername, sipSecret: newSecret },
          warning: `Secret updated but applying to Asterisk failed: ${applyErr.message}`,
        });
      }
      res.json({ success: true, data: { sipUsername: device.sipUsername, sipSecret: newSecret } });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/extensions/:id/webphone/enable — ensure the -wp device. */
  static async webphoneEnable(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.getById(req.params.id);
      if (!ext || ext.tenantId !== tenant.id) throw new NotFoundError('Extension');
      await requireExtensionTypePermission(req, ext.type, 'edit');
      ensureWebphoneAllowed(ext);
      const device = await enableWebphone(tenant, ext.id);
      res.json({ success: true, data: { webphoneEnabled: true, device: { sipUsername: device.sipUsername } } });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/extensions/:id/webphone/disable — remove the -wp device. */
  static async webphoneDisable(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.edit');
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.getById(req.params.id);
      if (!ext || ext.tenantId !== tenant.id) throw new NotFoundError('Extension');
      await requireExtensionTypePermission(req, ext.type, 'edit');
      await disableWebphone(tenant, ext.id);
      res.json({ success: true, data: { webphoneEnabled: false } });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/extensions/:id */
  static async remove(req, res, next) {
    try {
      ensureConfigured();
      await requirePermission(req, 'extensions.delete');
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.getById(req.params.id);
      if (!ext || ext.tenantId !== tenant.id) throw new NotFoundError('Extension');
      await requireExtensionTypePermission(req, ext.type, 'delete');
      // Calls routed to a deleted extension would just drop, so the routes must move first.
      const [routedNumbers, inbound] = await Promise.all([
        AsteriskNumber.listRoutedTo(ext.id),
        AsteriskInboundRoute.listByExtension(tenant.id, ext.extension),
      ]);
      if (routedNumbers.length || inbound.length) {
        const numbers = [
          ...routedNumbers.map((number) => number.number),
          ...inbound.map((route) => (route.cid ? `${route.did} (caller ${route.cid})` : route.did)),
        ];
        throw new BadRequestError(
          `Extension ${ext.extension} still receives calls from ${numbers.join(', ')}. ` +
          'Point those numbers somewhere else in Numbers or Inbound Routes, then delete the extension.'
        );
      }
      await AsteriskExtension.remove(ext.id);
      await applyTenantConfig(tenant.id);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/asterisk/webphone/me — per-user launcher state.
   * Auth-only: resolves the logged-in user's OWN webphone-enabled
   * extension in the current account's tenant. Returns { enabled:false } (never errors)
   * when the account has no tenant, the user owns no extension, or the webphone isn't on,
   * so the sidebar simply hides the launcher.
   */
  /** GET /integrations/asterisk/webphone/config — global (platform) webphone infra, read-only. */
  static async webphoneConfig(req, res, next) {
    try {
      res.json({ success: true, data: getGlobalWebphoneConfig() });
    } catch (error) {
      next(error);
    }
  }

  static async webphoneMe(req, res, next) {
    try {
      if (!isAsteriskDbConfigured()) return res.json({ success: true, data: { enabled: false } });
      let tenant;
      try {
        tenant = await resolveTenant(req);
      } catch {
        return res.json({ success: true, data: { enabled: false } });
      }
      const ext = await AsteriskExtension.findWebphoneEnabledByAssignedUser(tenant.id, req.user.id);
      if (!ext) return res.json({ success: true, data: { enabled: false } });
      res.json({
        success: true,
        data: {
          enabled: true,
          extensionId: ext.id,
          deskExtension: ext.extension,
          name: ext.displayName || `Extension ${ext.extension}`,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/asterisk/webphone/my-credentials — dialer creds for the logged-in
   * user's OWN webphone. Auth-only; resolves the owner's extension
   * then builds credentials. 404 when the user owns no webphone-enabled extension.
   */
  static async webphoneMyCredentials(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const ext = await AsteriskExtension.findWebphoneEnabledByAssignedUser(tenant.id, req.user.id);
      if (!ext) throw new NotFoundError('Webphone');
      const creds = await buildWebphoneCredentials(tenant, ext.id);
      res.json({ success: true, data: creds });
    } catch (error) {
      next(error);
    }
  }
}
