import crypto from 'crypto';
import { User } from '../models/User.js';
import { FreepbxExtensionDirectory } from '../models/FreepbxExtensionDirectory.js';
import { Extension } from '../models/Extension.js';
import { FreepbxExtensionsService } from '../services/freepbx-extensions.service.js';
import { FreepbxToolingExtensionsService } from '../services/freepbx-tooling-extensions.service.js';
import { FreepbxExtensionsOverviewService } from '../services/freepbx-extensions-overview.service.js';
import { FreepbxVoicemailPinService } from '../services/freepbx-voicemail-pin.service.js';
import { ForbiddenError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

function generateSecurePassword(length = 32) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%&*';
  const bytes = crypto.randomBytes(length);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars[bytes[i] % chars.length];
  }
  return result;
}

export class FreepbxExtensionsController {
  static getTargetUserId(req) {
    const requestedUserId = req.query.userId;
    if (!requestedUserId) return req.user.id;
    if (!req.user.isAdmin) {
      throw new ForbiddenError('Only admins can access other users\' settings');
    }
    return requestedUserId;
  }

  static requireSuperAdmin(req) {
    if (req.user?.role !== 'super_admin') {
      throw new ForbiddenError('Super admin only');
    }
  }

  static async getDirectory(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const data = await FreepbxExtensionDirectory.getByUserId(userId);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async refreshDirectory(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const settings = await User.getFreePbxSettingsRaw(userId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to fetch extensions.',
        });
      }

      const result = await FreepbxExtensionsService.testAndFetchExtensions(settings);
      const stored = await FreepbxExtensionDirectory.upsert(userId, result.extensions || []);

      logger.info(
        { userId, extensionCount: (result.extensions || []).length, pathExists: result.pathExists },
        'Refreshed FreePBX extension directory'
      );

      res.json({
        success: true,
        data: {
          ok: true,
          pathExists: result.pathExists,
          basePath: result.basePath,
          extensions: stored.extensions,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/freepbx/extensions/status
   * Return online/offline map via SSH (PJSIP).
   */
  static async getExtensionStatuses(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const settings = await User.getFreePbxSettingsRaw(userId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to fetch extension statuses.',
        });
      }

      const rawMap = await FreepbxExtensionsService.fetchPjsipStatusMap(settings);
      const statuses = {};
      for (const [k, v] of Object.entries(rawMap || {})) {
        const ext = String(k || '').trim();
        if (!/^\d+$/.test(ext)) continue;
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
   * GET /integrations/freepbx/extensions/:extensionId/voicemail-pin
   * Return current voicemail PIN from voicemail.conf via SSH.
   */
  static async getVoicemailPin(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const settings = await User.getFreePbxSettingsRaw(userId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to fetch voicemail PIN.',
        });
      }

      const { extensionId } = req.params;
      if (!extensionId || !/^\d+$/.test(String(extensionId))) {
        return res.status(400).json({
          success: false,
          error: 'Valid extension number is required.',
        });
      }

      const vmPassword = await FreepbxVoicemailPinService.fetchVoicemailPin(settings, String(extensionId));
      return res.json({
        success: true,
        data: { extensionId: String(extensionId), vmPassword: vmPassword || '' },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/freepbx/extensions/list
   * List all extensions via SSH + FreePBX tooling (no GraphQL)
   */
  static async listExtensionsGraphql(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const settings = await User.getFreePbxSettingsRaw(userId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to manage extensions.',
        });
      }

      const result = await FreepbxToolingExtensionsService.listExtensions(settings);

      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/freepbx/extensions/overview
   * One SSH session: list + status + source IPs, plus DB provision metadata.
   */
  static async getExtensionsOverview(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const settings = await User.getFreePbxSettingsRaw(userId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to manage extensions.',
        });
      }

      const data = await FreepbxExtensionsOverviewService.getOverview({ userId, freepbxSettings: settings });
      return res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /integrations/freepbx/extensions/:extensionId
   * Fetch a single extension's details via SSH + FreePBX tooling
   */
  static async getExtension(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const settings = await User.getFreePbxSettingsRaw(userId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to manage extensions.',
        });
      }

      const { extensionId } = req.params;
      if (!extensionId || !/^\d+$/.test(extensionId)) {
        return res.status(400).json({
          success: false,
          error: 'Valid extension number is required.',
        });
      }

      const ext = await FreepbxToolingExtensionsService.getExtension(settings, extensionId);

      res.json({
        success: true,
        data: ext,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /integrations/freepbx/extensions/create
   * Create a new extension via SSH + FreePBX tooling
   */
  static async createExtension(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const settings = await User.getFreePbxSettingsRaw(userId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to manage extensions.',
        });
      }

      const { extensionId, name, outboundCid, secret, vmEnable, vmPassword } = req.body;

      if (!extensionId || !name) {
        return res.status(400).json({
          success: false,
          error: 'Extension number and display name are required.',
        });
      }

      const extNum = String(extensionId).trim();
      if (!/^\d+$/.test(extNum)) {
        return res.status(400).json({
          success: false,
          error: 'Extension number must be numeric.',
        });
      }

      const extPassword = secret || generateSecurePassword();
      const vmEnabled = vmEnable !== false;
      const vmPasswordToUse = vmEnabled ? (vmPassword ? String(vmPassword) : extNum) : '';

      const created = await FreepbxToolingExtensionsService.createExtension(settings, {
        extensionId: extNum,
        name: String(name).trim(),
        outboundCid: outboundCid ? String(outboundCid).trim() : '',
        secret: extPassword,
        vmEnable: vmEnabled,
        vmPassword: vmPasswordToUse,
      });

      // Cache PBX fields in Supabase (source of truth remains FreePBX).
      // Do not fail the request if caching fails.
      try {
        await Extension.upsertPbx(userId, {
          extensionId: extNum,
          name: String(name).trim(),
          outboundCid: outboundCid ? String(outboundCid).trim() : '',
          tech: created?.tech || 'pjsip',
          dial: created?.dial || '',
          vmEnabled: vmEnabled,
          sipSecret: extPassword,
        });
      } catch {}

      logger.info({ userId, extensionId: extNum, name }, 'Created extension via SSH tooling');

      res.json({
        success: true,
        data: {
          ...created,
          extPassword,
          vmEnable: vmEnabled,
          vmPassword: vmPasswordToUse,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /integrations/freepbx/extensions/:extensionId
   * Update an extension via SSH + FreePBX tooling
   */
  static async updateExtension(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const settings = await User.getFreePbxSettingsRaw(userId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to manage extensions.',
        });
      }

      const { extensionId } = req.params;
      if (!extensionId || !/^\d+$/.test(extensionId)) {
        return res.status(400).json({
          success: false,
          error: 'Valid extension number is required.',
        });
      }

      const { name, outboundCid, secret, vmEnable, vmPassword } = req.body;

      const updateParams = { extensionId };
      if (name !== undefined) updateParams.name = String(name).trim();
      if (outboundCid !== undefined) updateParams.outboundCid = String(outboundCid).trim();
      if (secret !== undefined) updateParams.secret = String(secret);
      if (vmEnable !== undefined) updateParams.vmEnable = vmEnable;
      if (vmPassword !== undefined) updateParams.vmPassword = String(vmPassword);

      await FreepbxToolingExtensionsService.updateExtension(settings, updateParams);

      // Best-effort cache update (do not overwrite fields that weren't supplied).
      try {
        const patch = { extensionId };
        if (name !== undefined) patch.name = String(name).trim();
        if (outboundCid !== undefined) patch.outboundCid = String(outboundCid).trim();
        if (vmEnable !== undefined) patch.vmEnabled = vmEnable;
        if (secret !== undefined) patch.sipSecret = String(secret);
        await Extension.upsertPbx(userId, patch);
      } catch {}

      logger.info({ userId, extensionId, name }, 'Updated extension via SSH tooling');

      res.json({
        success: true,
        data: { extensionId, message: 'Extension updated successfully' },
      });
    } catch (error) {
      next(error);
    }
  }

  static async deleteExtension(req, res, next) {
    try {
      FreepbxExtensionsController.requireSuperAdmin(req);
      const userId = FreepbxExtensionsController.getTargetUserId(req);
      const settings = await User.getFreePbxSettingsRaw(userId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to manage extensions.',
        });
      }

      const { extensionId } = req.params;
      if (!extensionId || !/^\d+$/.test(extensionId)) {
        return res.status(400).json({
          success: false,
          error: 'Valid extension number is required.',
        });
      }

      await FreepbxToolingExtensionsService.deleteExtension(settings, extensionId);

      // Keep cache consistent (auto-delete requested behavior).
      try {
        await Extension.deleteByUserAndExtension(userId, extensionId);
      } catch {}

      logger.info({ userId, extensionId }, 'Deleted extension via SSH tooling');

      res.json({
        success: true,
        data: { extensionId, message: 'Extension deleted successfully' },
      });
    } catch (error) {
      next(error);
    }
  }
}

