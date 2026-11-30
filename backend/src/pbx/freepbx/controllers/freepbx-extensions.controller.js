import { User } from '../../../core/models/User.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { Extension } from '../../../core/models/Extension.js';
import { UserExtension } from '../../../core/models/UserExtension.js';
import { DeviceExtension } from '../../../core/models/DeviceExtension.js';
import { FreepbxGraphqlService } from '../services/freepbx-graphql.service.js';
import { FreepbxExtensionsOverviewService } from '../services/freepbx-extensions-overview.service.js';
import { FreepbxExtensionsService } from '../services/freepbx-extensions.service.js';
import { FreepbxVoicemailPinService } from '../services/freepbx-voicemail-pin.service.js';
import { ExtensionDisplayNameService } from '../../../core/services/extension-display-name.service.js';
import { ForbiddenError, NotFoundError } from '../../../utils/errors.js';
import { hasPermission, requirePermission } from '../../../utils/require-permission.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import {
  enableWebphoneForExtension as webphoneEnable,
  disableWebphoneForExtension as webphoneDisable,
  renameWebphoneForExtension as webphoneRename,
  generateSipSecret,
  requireSshCreds,
} from '../services/freepbx-webphone.service.js';

/** The dedicated WebRTC (webphone) extension number derived from a desk extension (201 -> 2010). */
function deriveWebrtcExt(deskExt) {
  return `${String(deskExt).trim()}0`;
}

/**
 * Provision + pair the WebRTC extension for a desk extension, tag its cache row so it is
 * hidden from the extensions list, and persist the webphone state on the desk extension row.
 */
async function enableWebphoneForDeskExtension({ accountId, settings, deskExt, deskName }) {
  const webrtcExt = deriveWebrtcExt(deskExt);
  const secret = generateSipSecret();

  // Full post-enable pair set for the account (existing pairs + this one), so the ring-group
  // reconcile inside the orchestrator is self-healing rather than a blind add.
  const ringGroupPairs = [
    ...(await Extension.findWebphonePairs(accountId)).filter((p) => p.deskExt !== String(deskExt)),
    { deskExt: String(deskExt), webrtcExt: String(webrtcExt) },
  ];

  const { steps, capturedFollowMe } = await webphoneEnable(settings, { webrtcExt, secret, deskExt, deskName, ringGroupPairs });

  // Tag the WebRTC extension's cache row type='webrtc' so the overview/list hide it.
  try {
    await Extension.upsertPbx(accountId, { extensionId: webrtcExt, type: 'webrtc', name: deskName });
  } catch (e) {
    logger.warn({ accountId, webrtcExt, err: e?.message }, 'Failed to tag webrtc extension cache row');
  }

  await Extension.updateWebphone(accountId, deskExt, {
    enabled: true,
    webrtcExt,
    sipSecret: secret,
    status: 'provisioned',
    provisionedAt: new Date().toISOString(),
    pairPrevFollowme: capturedFollowMe,
  });

  return { webrtcExt, steps };
}

/** Unpair + delete the WebRTC extension and clear the webphone state on the desk ext row. */
async function disableWebphoneForDeskExtension({ accountId, settings, deskExt, webphoneCfg }) {
  const webrtcExt = webphoneCfg?.webrtcExt || deriveWebrtcExt(deskExt);
  const prevFollowMe = webphoneCfg?.pairPrevFollowme || null;

  // Pairs that remain enabled after this one is removed; the orchestrator strips `webrtcExt`
  // from every ring group while preserving those other pairs.
  const ringGroupPairs = (await Extension.findWebphonePairs(accountId)).filter((p) => p.deskExt !== String(deskExt));

  const { steps } = await webphoneDisable(settings, { webrtcExt, deskExt, prevFollowMe, ringGroupPairs });

  try { await Extension.deleteByAccountAndExtNumber(accountId, webrtcExt); } catch { /* noop */ }
  await Extension.updateWebphone(accountId, deskExt, {
    enabled: false,
    webrtcExt: null,
    sipSecret: null,
    status: 'deprovisioned',
    provisionedAt: null,
    pairPrevFollowme: null,
  });

  return { webrtcExt, steps };
}

function requireGraphqlCreds(settings) {
  if (!settings?.graphql_client_id || !settings?.graphql_client_secret) {
    return {
      ok: false,
      error: 'GraphQL API credentials (Client ID and Secret) are required. Configure them in FreePBX Integration settings.',
    };
  }
  const host = settings.graphql_host || settings.ssh_host || settings.host || '';
  if (!host) {
    return { ok: false, error: 'No FreePBX host configured for GraphQL API.' };
  }
  return { ok: true };
}

const EXTENSION_TYPE_PERMISSION_SEGMENTS = {
  user: 'users',
  department: 'departments',
  common_area: 'common_area',
  room: 'rooms',
};

function normalizeExtensionType(type) {
  return ['user', 'department', 'common_area', 'room'].includes(type) ? type : 'room';
}

function getExtensionTypePermission(type, action) {
  const segment = EXTENSION_TYPE_PERMISSION_SEGMENTS[normalizeExtensionType(type)] || EXTENSION_TYPE_PERMISSION_SEGMENTS.user;
  return `extensions.${segment}.${action}`;
}

async function requireExtensionTypePermission(req, type, action) {
  const allowed = await hasPermission(req, getExtensionTypePermission(type, action));
  if (!allowed) {
    throw new ForbiddenError('You do not have permission to perform this action for this extension type');
  }
}

async function getScopedExtensionOrThrow(req, accountId, extensionId, action) {
  const ext = await Extension.findByAccountAndExtNumber(accountId, extensionId);
  if (!ext) {
    throw new NotFoundError('Extension');
  }
  await requireExtensionTypePermission(req, ext.type, action);
  return ext;
}

async function syncPbxExtensionNameAfterAssignmentChange({
  accountId,
  extensionId,
  settings,
  previousAssignedUserName,
  nextAssignedUserName,
  type,
}) {
  const check = requireGraphqlCreds(settings);
  if (!check.ok) {
    logger.warn({ accountId, extensionId, error: check.error }, 'Skipping PBX display-name sync after assignment change');
    return;
  }

  const current = await FreepbxGraphqlService.fetchExtension(settings, extensionId);
  const resolvedName = ExtensionDisplayNameService.resolveNextPbxDisplayName({
    currentName: current?.name,
    previousAssignedUserName,
    nextAssignedUserName,
    extNumber: extensionId,
    type: type || 'user',
  });

  if (!resolvedName || resolvedName === String(current?.name || '').trim()) {
    return;
  }

  await FreepbxGraphqlService.updateExtension(settings, { extensionId, name: resolvedName });
  await FreepbxGraphqlService.applyConfig(settings);

  try {
    await Extension.upsertPbx(accountId, { extensionId, name: resolvedName });
  } catch {}

  // If the webphone is enabled for this desk extension, mirror the new display name onto
  // the paired WebRTC extension (CID Name alias) so the two identities stay in sync.
  try {
    const cfg = await Extension.getWebphoneConfig(accountId, extensionId);
    if (cfg?.enabled && cfg.webrtcExt && requireSshCreds(settings).ok) {
      await webphoneRename(settings, { webrtcExt: cfg.webrtcExt, newName: resolvedName });
      try { await Extension.upsertPbx(accountId, { extensionId: cfg.webrtcExt, type: 'webrtc', name: resolvedName }); } catch {}
    }
  } catch (e) {
    logger.warn({ accountId, extensionId, err: e?.message }, 'Failed to mirror name onto webrtc extension after assignment change');
  }
}

export class FreepbxExtensionsController {
  /**
   * GET /integrations/freepbx/extensions/overview
   */
  static async getOverview(req, res, next) {
    try {
      await requirePermission(req, 'extensions.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const check = requireGraphqlCreds(settings);
      if (!check.ok) {
        return res.status(400).json({ success: false, error: check.error });
      }

      const data = await FreepbxExtensionsOverviewService.getOverview({ accountId, freepbxSettings: settings });
      const extensions = [];
      for (const ext of data.extensions || []) {
        if (await hasPermission(req, getExtensionTypePermission(ext.type, 'view'))) {
          extensions.push(ext);
        }
      }
      return res.json({ success: true, data: { ...data, totalCount: extensions.length, extensions } });
    } catch (error) {
      if (error.message && error.message.includes('GraphQL API is unreachable')) {
        return res.status(502).json({ success: false, error: error.message });
      }
      next(error);
    }
  }

  /**
   * GET /integrations/freepbx/extensions/list
   */
  static async listExtensions(req, res, next) {
    try {
      await requirePermission(req, 'extensions.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const check = requireGraphqlCreds(settings);
      if (!check.ok) {
        return res.status(400).json({ success: false, error: check.error });
      }

      const result = await FreepbxGraphqlService.fetchAllExtensions(settings);
      // Hide WiseCall-internal WebRTC (per-extension webphone) extensions from the picker.
      const webrtcExtSet = new Set(await Extension.findWebphoneWebrtcExtNumbers(accountId));
      const extensions = [];
      for (const ext of result.extensions || []) {
        if (webrtcExtSet.has(String(ext.extensionId).trim())) continue;
        if (await hasPermission(req, getExtensionTypePermission(ext.type, 'view'))) {
          extensions.push(ext);
        }
      }
      res.json({ success: true, data: { ...result, extensions } });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /integrations/freepbx/extensions/create
   */
  static async createExtension(req, res, next) {
    try {
      await requirePermission(req, 'extensions.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const check = requireGraphqlCreds(settings);
      if (!check.ok) {
        return res.status(400).json({ success: false, error: check.error });
      }

      const { extensionId, name, outboundCid, secret, vmEnable, vmPassword, type, webphoneEnabled } = req.body;

      if (!extensionId || !name) {
        return res.status(400).json({ success: false, error: 'Extension number and display name are required.' });
      }

      const extNum = String(extensionId).trim();
      if (!/^\d+$/.test(extNum)) {
        return res.status(400).json({ success: false, error: 'Extension number must be numeric.' });
      }

      // Gate the Enable Webphone option on the account-level toggle + PBX access before we
      // create anything, so a rejected webphone request doesn't leave a half-made extension.
      if (webphoneEnabled === true) {
        if (!settings.webphone_enabled) {
          return res.status(400).json({ success: false, error: 'Webphone is not enabled for this account. Enable it in Webphone settings first.' });
        }
        const ssh = requireSshCreds(settings);
        if (!ssh.ok) {
          return res.status(400).json({ success: false, error: ssh.error });
        }
        const webrtcExt = deriveWebrtcExt(extNum);
        let collision = false;
        try { await FreepbxGraphqlService.fetchExtension(settings, webrtcExt); collision = true; } catch { collision = false; }
        if (collision) {
          return res.status(409).json({ success: false, error: `Cannot enable webphone: extension ${webrtcExt} already exists on the PBX.` });
        }
      }

      const extType = normalizeExtensionType(type);
      await requireExtensionTypePermission(req, extType, 'edit');

      await FreepbxGraphqlService.addExtension(settings, {
        extensionId: extNum,
        name: String(name).trim(),
        outboundCid: outboundCid ? String(outboundCid).trim() : '',
        vmEnable: vmEnable !== false,
        vmPassword: vmEnable !== false && vmPassword ? String(vmPassword) : undefined,
      });

      await FreepbxGraphqlService.applyConfig(settings);

      let passwordSet = false;
      if (secret) {
        try {
          await FreepbxGraphqlService.updateExtension(settings, {
            extensionId: extNum,
            name: String(name).trim(),
            extPassword: String(secret),
          });
          passwordSet = true;
          await FreepbxGraphqlService.applyConfig(settings);
        } catch (pwErr) {
          logger.warn({ err: pwErr?.message, extensionId: extNum }, 'Failed to set SIP password after create — extension was created with auto-generated password');
        }
      }

      const created = await FreepbxGraphqlService.fetchExtension(settings, extNum);

      try {
        await Extension.upsertPbx(accountId, {
          extensionId: extNum,
          type: extType,
          name: created.name,
          outboundCid: created.outboundCid,
          tech: created.tech,
          dial: created.dial,
          vmEnabled: created.vmEnabled,
          sipSecret: created.extPassword,
        });
      } catch {}

      let webphone = null;
      if (webphoneEnabled === true) {
        try {
          const r = await enableWebphoneForDeskExtension({
            accountId,
            settings,
            deskExt: extNum,
            deskName: String(name).trim(),
          });
          webphone = { enabled: true, webrtcExt: r.webrtcExt, steps: r.steps };
        } catch (wpErr) {
          logger.error({ accountId, extensionId: extNum, err: wpErr?.message }, 'Failed to enable webphone for new extension');
          try { await Extension.updateWebphone(accountId, extNum, { enabled: false, status: 'error' }); } catch { /* noop */ }
          webphone = { enabled: false, error: wpErr.message };
        }
      }

      logger.info({ accountId, extensionId: extNum, name, webphone: Boolean(webphone?.enabled) }, 'Created extension via GraphQL');

      res.json({
        success: true,
        data: {
          ...created,
          extPassword: created.extPassword || secret || '',
          vmEnable: vmEnable !== false,
          vmPassword: vmPassword || '',
          webphone,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/freepbx/extensions/:extensionId
   */
  static async getExtension(req, res, next) {
    try {
      await requirePermission(req, 'extensions.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const check = requireGraphqlCreds(settings);
      if (!check.ok) {
        return res.status(400).json({ success: false, error: check.error });
      }

      const { extensionId } = req.params;
      if (!extensionId || !/^\d+$/.test(extensionId)) {
        return res.status(400).json({ success: false, error: 'Valid extension number is required.' });
      }

      await getScopedExtensionOrThrow(req, accountId, extensionId, 'view');

      const ext = await FreepbxGraphqlService.fetchExtension(settings, extensionId);
      res.json({ success: true, data: ext });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /integrations/freepbx/extensions/:extensionId
   */
  static async updateExtension(req, res, next) {
    try {
      await requirePermission(req, 'extensions.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const check = requireGraphqlCreds(settings);
      if (!check.ok) {
        return res.status(400).json({ success: false, error: check.error });
      }

      const { extensionId } = req.params;
      if (!extensionId || !/^\d+$/.test(extensionId)) {
        return res.status(400).json({ success: false, error: 'Valid extension number is required.' });
      }

      const { name, outboundCid, secret, vmEnable, vmPassword, type, voicemailToEmail, webphoneEnabled } = req.body;
      const existingExt = await Extension.findByAccountAndExtNumber(accountId, extensionId);
      if (!existingExt) {
        return res.status(404).json({ success: false, error: 'Extension not found.' });
      }
      await requireExtensionTypePermission(req, existingExt.type, 'edit');

      // Validate voicemail_to_email up front so the rest of the request stays untouched on bad input.
      // Treat undefined as "not provided" (no change), null/empty string as "clear", any string as candidate.
      let normalizedVoicemailToEmail; // undefined = unchanged, null = clear, string = set
      if (voicemailToEmail !== undefined) {
        if (voicemailToEmail === null) {
          normalizedVoicemailToEmail = null;
        } else {
          const candidate = String(voicemailToEmail).trim();
          if (!candidate) {
            normalizedVoicemailToEmail = null;
          } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
            return res.status(400).json({
              success: false,
              error: 'voicemailToEmail must be a valid email address or empty.',
            });
          } else {
            normalizedVoicemailToEmail = candidate;
          }
        }
      }

      const updateParams = { extensionId };
      if (name !== undefined) updateParams.name = String(name).trim();
      if (outboundCid !== undefined) updateParams.outboundCid = String(outboundCid).trim();
      if (secret !== undefined && secret) updateParams.extPassword = String(secret);
      if (vmEnable !== undefined) updateParams.vmEnable = vmEnable;
      if (vmPassword !== undefined && vmPassword) updateParams.vmPassword = String(vmPassword);

      const current = await FreepbxGraphqlService.fetchExtension(settings, extensionId);
      if (!updateParams.name) updateParams.name = current.name || extensionId;
      if (!updateParams.extPassword) updateParams.extPassword = current.extPassword;

      try {
        await FreepbxGraphqlService.updateExtension(settings, updateParams);
      } catch (updateErr) {
        logger.error({ accountId, extensionId, error: updateErr.message }, 'GraphQL updateExtension failed');
        return res.status(422).json({ success: false, error: updateErr.message });
      }
      await FreepbxGraphqlService.applyConfig(settings);

      const extType = type !== undefined ? normalizeExtensionType(type) : undefined;
      if (extType) {
        await requireExtensionTypePermission(req, extType, 'edit');
      }

      if (extType && extType !== 'user') {
        await UserExtension.clearForExtension(existingExt.id);
      }

      try {
        const patch = { extensionId };
        if (extType) patch.type = extType;
        if (name !== undefined) patch.name = String(name).trim();
        if (outboundCid !== undefined) patch.outboundCid = String(outboundCid).trim();
        if (vmEnable !== undefined) patch.vmEnabled = vmEnable;
        if (secret) patch.sipSecret = String(secret);
        await Extension.upsertPbx(accountId, patch);
      } catch {}

      // WiseCall-only field; persisted directly so PBX syncs never overwrite it.
      if (normalizedVoicemailToEmail !== undefined) {
        try {
          await Extension.updateVoicemailToEmail(accountId, existingExt.id, normalizedVoicemailToEmail);
        } catch (vmEmailErr) {
          logger.error(
            { accountId, extensionId, error: vmEmailErr?.message },
            'Failed to persist voicemail_to_email for extension'
          );
        }
      }

      // --- Per-extension webphone: enable / disable / name-mirror -----------------------
      let webphone = null;
      const isWebphoneEnabled = Boolean(existingExt.webphoneEnabled);
      const wantWebphoneEnabled = webphoneEnabled === undefined ? isWebphoneEnabled : (webphoneEnabled === true);
      const newNameTrim = name !== undefined ? String(name).trim() : null;
      const deskName = newNameTrim || current.name || existingExt.name || extensionId;
      const nameChanged = newNameTrim !== null && newNameTrim !== String(existingExt.name || '').trim();

      try {
        if (wantWebphoneEnabled && !isWebphoneEnabled) {
          // Turning the webphone ON.
          if (!settings.webphone_enabled) {
            return res.status(400).json({ success: false, error: 'Webphone is not enabled for this account. Enable it in Webphone settings first.' });
          }
          const ssh = requireSshCreds(settings);
          if (!ssh.ok) return res.status(400).json({ success: false, error: ssh.error });

          const webrtcExt = deriveWebrtcExt(extensionId);
          let collision = false;
          try { await FreepbxGraphqlService.fetchExtension(settings, webrtcExt); collision = true; } catch { collision = false; }
          if (collision && existingExt.webphoneWebrtcExt !== webrtcExt) {
            return res.status(409).json({ success: false, error: `Cannot enable webphone: extension ${webrtcExt} already exists on the PBX.` });
          }
          const r = await enableWebphoneForDeskExtension({ accountId, settings, deskExt: extensionId, deskName });
          webphone = { enabled: true, webrtcExt: r.webrtcExt, steps: r.steps };
        } else if (!wantWebphoneEnabled && isWebphoneEnabled) {
          // Turning the webphone OFF.
          const ssh = requireSshCreds(settings);
          if (!ssh.ok) return res.status(400).json({ success: false, error: ssh.error });
          const cfg = await Extension.getWebphoneConfig(accountId, extensionId);
          const r = await disableWebphoneForDeskExtension({ accountId, settings, deskExt: extensionId, webphoneCfg: cfg });
          webphone = { enabled: false, webrtcExt: r.webrtcExt, steps: r.steps };
        } else if (wantWebphoneEnabled && isWebphoneEnabled && nameChanged && requireSshCreds(settings).ok) {
          // Webphone stays on but the desk name changed: mirror it onto the webrtc extension.
          const cfg = await Extension.getWebphoneConfig(accountId, extensionId);
          const webrtcExt = cfg?.webrtcExt || deriveWebrtcExt(extensionId);
          const r = await webphoneRename(settings, { webrtcExt, newName: deskName });
          try { await Extension.upsertPbx(accountId, { extensionId: webrtcExt, type: 'webrtc', name: deskName }); } catch { /* noop */ }
          webphone = { enabled: true, webrtcExt, steps: r.steps };
        }
      } catch (wpErr) {
        logger.error({ accountId, extensionId, err: wpErr?.message }, 'Webphone update failed');
        try { await Extension.updateWebphone(accountId, extensionId, { status: 'error' }); } catch { /* noop */ }
        webphone = { enabled: wantWebphoneEnabled, error: wpErr.message };
      }

      logger.info({ accountId, extensionId, name, webphone: webphone ? webphone.enabled : undefined }, 'Updated extension via GraphQL');

      res.json({
        success: true,
        data: { extensionId, message: 'Extension updated successfully', webphone },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /integrations/freepbx/extensions/:extensionId
   */
  static async deleteExtension(req, res, next) {
    try {
      await requirePermission(req, 'extensions.delete');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const check = requireGraphqlCreds(settings);
      if (!check.ok) {
        return res.status(400).json({ success: false, error: check.error });
      }

      const { extensionId } = req.params;
      if (!extensionId || !/^\d+$/.test(extensionId)) {
        return res.status(400).json({ success: false, error: 'Valid extension number is required.' });
      }

      const scopedExt = await getScopedExtensionOrThrow(req, accountId, extensionId, 'delete');

      // If this desk extension has a webphone enabled, cleanly tear down the paired WebRTC
      // extension first so no orphaned webrtc endpoint or Follow-Me ring list is left behind.
      if (scopedExt.webphoneEnabled && requireSshCreds(settings).ok) {
        try {
          const cfg = await Extension.getWebphoneConfig(accountId, extensionId);
          await disableWebphoneForDeskExtension({ accountId, settings, deskExt: extensionId, webphoneCfg: cfg });
        } catch (wpErr) {
          logger.error({ accountId, extensionId, err: wpErr?.message }, 'Failed to tear down webphone before extension delete');
        }
      }

      await FreepbxGraphqlService.deleteExtension(settings, extensionId);
      await FreepbxGraphqlService.applyConfig(settings);

      try {
        await Extension.deleteByAccountAndExtNumber(accountId, extensionId);
      } catch {}

      logger.info({ accountId, extensionId }, 'Deleted extension via GraphQL');

      res.json({
        success: true,
        data: { extensionId, message: 'Extension deleted successfully' },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /integrations/freepbx/extensions/bulk-delete
   */
  static async bulkDeleteExtensions(req, res, next) {
    try {
      await requirePermission(req, 'extensions.delete');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const check = requireGraphqlCreds(settings);
      if (!check.ok) {
        return res.status(400).json({ success: false, error: check.error });
      }

      const extensionIds = Array.isArray(req.body?.extensionIds) ? req.body.extensionIds : [];
      if (extensionIds.length === 0) {
        return res.status(400).json({ success: false, error: 'At least one extension is required.' });
      }

      const valid = extensionIds.map((id) => String(id || '').trim()).filter((id) => /^\d+$/.test(id));
      const scoped = [];
      const webphoneEnabledExts = [];
      for (const extId of valid) {
        const ext = await Extension.findByAccountAndExtNumber(accountId, extId);
        if (!ext) continue;
        await requireExtensionTypePermission(req, ext.type, 'delete');
        scoped.push(extId);
        if (ext.webphoneEnabled) webphoneEnabledExts.push(extId);
      }

      // Tear down any paired WebRTC extensions before deleting their desk extensions.
      if (webphoneEnabledExts.length > 0 && requireSshCreds(settings).ok) {
        for (const extId of webphoneEnabledExts) {
          try {
            const cfg = await Extension.getWebphoneConfig(accountId, extId);
            await disableWebphoneForDeskExtension({ accountId, settings, deskExt: extId, webphoneCfg: cfg });
          } catch (wpErr) {
            logger.error({ accountId, extensionId: extId, err: wpErr?.message }, 'Failed to tear down webphone before bulk delete');
          }
        }
      }

      let deleted = 0;
      const errors = [];

      for (const extId of scoped) {
        try {
          await FreepbxGraphqlService.deleteExtension(settings, extId);
          deleted++;
        } catch (err) {
          errors.push(`${extId}: ${err?.message || 'failed'}`);
        }
      }

      if (deleted > 0) {
        await FreepbxGraphqlService.applyConfig(settings);
      }

      try {
        await Extension.deleteByAccountAndExtNumbers(accountId, scoped);
      } catch {}

      logger.info({ accountId, extensionIds: scoped, deleted }, 'Bulk deleted extensions via GraphQL');

      if (errors.length > 0) {
        return res.json({
          success: true,
          data: { deleted, extensionIds: scoped, warnings: errors },
        });
      }

      res.json({
        success: true,
        data: { deleted, extensionIds: scoped },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /integrations/freepbx/extensions/bulk-type
   *
   * Bulk-change the WiseCall-only `type` field for a set of extensions.
   * Deliberately does NOT touch the PBX: `type` (user/room/department/common_area)
   * is a WiseCall categorization used for UI grouping and permission scoping;
   * FreePBX has no equivalent concept. Skipping the PBX round-trip also
   * preserves the extension display name exactly as configured on the PBX.
   *
   * Body: { extensionIds: string[], type: 'room' | 'department' | 'common_area' | 'user' }
   *
   * `user` is accepted at the API level for completeness but the UI restricts it,
   * because assigning a specific user still requires the per-extension
   * assignUser flow.
   */
  static async bulkUpdateType(req, res, next) {
    try {
      await requirePermission(req, 'extensions.edit');
      const accountId = await resolveTargetAccountId(req);

      const rawType = req.body?.type;
      const newType = normalizeExtensionType(rawType);
      if (rawType && newType !== rawType) {
        return res.status(400).json({
          success: false,
          error: `Invalid extension type: ${rawType}. Must be one of user, room, department, common_area.`,
        });
      }

      const extensionIds = Array.isArray(req.body?.extensionIds) ? req.body.extensionIds : [];
      if (extensionIds.length === 0) {
        return res.status(400).json({ success: false, error: 'At least one extension is required.' });
      }

      const valid = extensionIds.map((id) => String(id || '').trim()).filter((id) => /^\d+$/.test(id));
      if (valid.length === 0) {
        return res.status(400).json({ success: false, error: 'No valid extension numbers provided.' });
      }

      // Caller must have edit permission on BOTH the current type and the target type
      // for every affected extension. Any extension that fails the check is skipped and
      // reported back so the frontend can show a per-extension summary.
      const scoped = [];
      const skipped = [];
      for (const extNum of valid) {
        const ext = await Extension.findByAccountAndExtNumber(accountId, extNum);
        if (!ext) {
          skipped.push({ extensionId: extNum, reason: 'not_found' });
          continue;
        }
        const currentType = ext.type || 'user';
        if (currentType === newType) {
          skipped.push({ extensionId: extNum, reason: 'no_change' });
          continue;
        }
        const canEditCurrent = await hasPermission(req, getExtensionTypePermission(currentType, 'edit'));
        const canEditTarget = await hasPermission(req, getExtensionTypePermission(newType, 'edit'));
        if (!canEditCurrent || !canEditTarget) {
          skipped.push({ extensionId: extNum, reason: 'forbidden' });
          continue;
        }
        scoped.push(extNum);
      }

      if (scoped.length === 0) {
        return res.json({
          success: true,
          data: { updated: 0, extensionIds: [], type: newType, skipped },
        });
      }

      const affected = await Extension.bulkSetTypeByAccountAndExtNumbers(accountId, scoped, newType);

      // When switching away from 'user', clear any user_extensions assignment
      // so a room/department/common_area doesn't retain a stale user link.
      // (Matches the single-edit path in updateExtension().)
      if (newType !== 'user') {
        for (const row of affected) {
          try {
            await UserExtension.clearForExtension(row.id);
          } catch (clearErr) {
            logger.warn(
              { accountId, extensionId: row.extNumber, err: clearErr?.message },
              'Failed to clear user_extensions after bulk type change'
            );
          }
        }
      }

      logger.info(
        { accountId, extensionIds: scoped, newType, updated: affected.length, skipped: skipped.length },
        'Bulk updated extension type (WiseCall-only, no PBX round-trip)'
      );

      res.json({
        success: true,
        data: {
          updated: affected.length,
          extensionIds: affected.map((r) => r.extNumber),
          type: newType,
          skipped,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/freepbx/extensions/:extensionId/voicemail-pin
   */
  static async getVoicemailPin(req, res, next) {
    try {
      await requirePermission(req, 'extensions.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const { extensionId } = req.params;
      if (!extensionId || !/^\d+$/.test(String(extensionId))) {
        return res.status(400).json({ success: false, error: 'Valid extension number is required.' });
      }
      await getScopedExtensionOrThrow(req, accountId, String(extensionId), 'view');

      const gqlCheck = requireGraphqlCreds(settings);
      if (gqlCheck.ok) {
        try {
          const vm = await FreepbxGraphqlService.fetchVoiceMail(settings, String(extensionId));
          if (vm.password) {
            return res.json({
              success: true,
              data: { extensionId: String(extensionId), vmPassword: vm.password },
            });
          }
        } catch (err) {
          logger.warn({ err: err?.message, extensionId }, 'GraphQL fetchVoiceMail failed, trying SSH fallback');
        }
      }

      if (settings?.ssh_host && settings?.ssh_username && (settings?.ssh_password || settings?.ssh_private_key)) {
        const vmPassword = await FreepbxVoicemailPinService.fetchVoicemailPin(settings, String(extensionId));
        return res.json({
          success: true,
          data: { extensionId: String(extensionId), vmPassword: vmPassword || '' },
        });
      }

      return res.json({
        success: true,
        data: { extensionId: String(extensionId), vmPassword: '' },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /integrations/freepbx/extensions/refresh
   */
  static async refreshExtensions(req, res, next) {
    try {
      await requirePermission(req, 'extensions.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to fetch extensions.',
        });
      }

      const result = await FreepbxExtensionsService.testAndFetchExtensions(settings);

      logger.info(
        { accountId, extensionCount: (result.extensions || []).length, pathExists: result.pathExists },
        'Fetched live FreePBX extensions'
      );

      res.json({
        success: true,
        data: {
          ok: true,
          pathExists: result.pathExists,
          basePath: result.basePath,
          extensions: result.extensions || [],
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/freepbx/extensions/status
   */
  static async getExtensionStatuses(req, res, next) {
    try {
      await requirePermission(req, 'extensions.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to fetch extension statuses.',
        });
      }

      const rawMap = await FreepbxExtensionsService.fetchPjsipStatusMap(settings);
      const cachedExtensions = await Extension.findByAccount(accountId);
      const visibleExtensionNumbers = new Set();
      for (const ext of cachedExtensions) {
        if (ext.type === 'webrtc') continue; // WiseCall-internal webphone endpoint; never surfaced
        if (await hasPermission(req, getExtensionTypePermission(ext.type, 'view'))) {
          visibleExtensionNumbers.add(String(ext.extNumber));
        }
      }
      const statuses = {};
      for (const [k, v] of Object.entries(rawMap || {})) {
        const ext = String(k || '').trim();
        if (!/^\d+$/.test(ext)) continue;
        if (visibleExtensionNumbers.size > 0 && !visibleExtensionNumbers.has(ext)) continue;
        statuses[ext] = String(v || '').toLowerCase() === 'online' ? 'online' : 'offline';
      }

      return res.json({
        success: true,
        data: { statuses },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /integrations/freepbx/extensions/:extensionId/devices
   */
  static async replaceExtensionDevices(req, res, next) {
    try {
      await requirePermission(req, 'extensions.edit');
      const accountId = await resolveTargetAccountId(req);
      const { extensionId } = req.params;
      if (!extensionId || !/^\d+$/.test(String(extensionId))) {
        return res.status(400).json({ success: false, error: 'Valid extension number is required.' });
      }
      await getScopedExtensionOrThrow(req, accountId, String(extensionId), 'edit');
      const deviceIds = Array.isArray(req.body?.deviceIds) ? req.body.deviceIds : [];
      await DeviceExtension.replaceDevicesForExtension(accountId, String(extensionId), deviceIds);
      return res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /integrations/freepbx/extensions/:extensionId/assign
   */
  static async assignUser(req, res, next) {
    try {
      await requirePermission(req, 'extensions.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const { extensionId } = req.params;
      const { userId: assignUserId } = req.body || {};

      if (!extensionId || !assignUserId) {
        return res.status(400).json({ success: false, error: 'Extension ID and user ID are required.' });
      }

      const ext = await Extension.findByAccountAndExtNumber(accountId, extensionId);
      if (!ext) {
        return res.status(404).json({ success: false, error: 'Extension not found.' });
      }
      await requireExtensionTypePermission(req, ext.type, 'edit');

      const assignedUser = await User.findById(assignUserId);
      if (assignedUser.accountId !== accountId || !['account_owner', 'account_admin', 'user'].includes(assignedUser.role)) {
        return res.status(400).json({ success: false, error: 'Selected user is not a member of this account.' });
      }

      const previousAssignment = await UserExtension.findPrimaryForExtension(ext.id);
      const result = await UserExtension.assign(assignUserId, ext.id);
      await syncPbxExtensionNameAfterAssignmentChange({
        accountId,
        extensionId: String(extensionId),
        settings,
        previousAssignedUserName: ExtensionDisplayNameService.getAssignedUserFullName(previousAssignment),
        nextAssignedUserName: ExtensionDisplayNameService.getAssignedUserFullName(assignedUser),
        type: ext.type,
      });
      return res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /integrations/freepbx/extensions/:extensionId/assign/:assignUserId
   */
  static async unassignUser(req, res, next) {
    try {
      await requirePermission(req, 'extensions.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const { extensionId, assignUserId } = req.params;

      const ext = await Extension.findByAccountAndExtNumber(accountId, extensionId);
      if (!ext) {
        return res.status(404).json({ success: false, error: 'Extension not found.' });
      }
      await requireExtensionTypePermission(req, ext.type, 'edit');

      const previousAssignment = await UserExtension.findPrimaryForExtension(ext.id);
      await UserExtension.unassign(assignUserId, ext.id);
      await syncPbxExtensionNameAfterAssignmentChange({
        accountId,
        extensionId: String(extensionId),
        settings,
        previousAssignedUserName: ExtensionDisplayNameService.getAssignedUserFullName(previousAssignment),
        nextAssignedUserName: '',
        type: ext.type,
      });
      return res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/freepbx/extensions/:extensionId/users
   */
  static async listExtensionUsers(req, res, next) {
    try {
      await requirePermission(req, 'extensions.view');
      const accountId = await resolveTargetAccountId(req);
      const { extensionId } = req.params;

      const ext = await Extension.findByAccountAndExtNumber(accountId, extensionId);
      if (!ext) {
        return res.status(404).json({ success: false, error: 'Extension not found.' });
      }
      await requireExtensionTypePermission(req, ext.type, 'view');

      const users = await UserExtension.listByExtension(ext.id);
      return res.json({ success: true, data: users });
    } catch (error) {
      next(error);
    }
  }
}
