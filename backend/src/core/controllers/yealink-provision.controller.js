import { Device, normalizeMac } from '../models/Device.js';
import { DeviceExtension } from '../models/DeviceExtension.js';
import { DeviceProvisionLog } from '../models/DeviceProvisionLog.js';
import { YealinkProvisionService } from '../services/yealink-provision.service.js';
import { FreepbxGraphqlService } from '../../pbx/freepbx/services/freepbx-graphql.service.js';
import { User } from '../models/User.js';
import { Site } from '../models/Site.js';
import { AccountSettings } from '../models/AccountSettings.js';
import { GlobalSettings } from '../models/GlobalSettings.js';
import { Account } from '../models/Account.js';
import { AsteriskTenant } from '../../pbx/asterisk/tenant/tenant.model.js';
import { buildAsteriskYealinkAccounts } from '../../pbx/asterisk/devices/asterisk-device-link.service.js';
import { ExtensionDisplayNameService } from '../services/extension-display-name.service.js';
import { logger } from '../../utils/logger.js';
import { ForbiddenError } from '../../utils/errors.js';
import { requirePermission } from '../../utils/require-permission.js';
import { resolveTargetAccountId } from '../../utils/account-scope.js';

const MAC_REGEX = /^[0-9a-f]{12}$/i;

function validateMac(raw) {
  const cleaned = normalizeMac(raw);
  return MAC_REGEX.test(cleaned) ? cleaned : null;
}

export class YealinkProvisionController {
  static getTargetUserId(req) {
    const requestedUserId = req.query.userId;
    if (!requestedUserId) return req.user.id;
    if (!req.user.isAdmin) {
      throw new ForbiddenError('Only admins can access other users\' settings');
    }
    return String(requestedUserId);
  }

  /**
   * GET /api/v1/yealink/provisions
   * Deprecated: provisioning is device-centric now. Use /api/v1/devices.
   */
  static async list(req, res, next) {
    try {
      res.status(410).json({ success: false, error: 'Deprecated. Use /api/v1/devices.' });
    } catch (err) {
      next(err);
    }
  }

  static async listLogs(req, res, next) {
    try {
      await requirePermission(req, 'yealink_provision.view');
      const accountId = await resolveTargetAccountId(req);
      const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
      const offset = parseInt(req.query.offset, 10) || 0;
      const [logs, total] = await Promise.all([
        DeviceProvisionLog.listByAccount(accountId, { limit, offset }),
        DeviceProvisionLog.countByAccount(accountId),
      ]);
      res.json({ success: true, logs, total });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/yealink/provisions
   * Deprecated: provisioning is device-centric now. Use /api/v1/devices.
   */
  static async upsert(req, res, next) {
    try {
      return res.status(410).json({ success: false, error: 'Deprecated. Use /api/v1/devices.' });
    } catch (err) {
      next(err);
    }
  }

  /**
   * DELETE /api/v1/yealink/provisions/:extensionId
   * Deprecated: provisioning is device-centric now. Use /api/v1/devices.
   */
  static async remove(req, res, next) {
    try {
      return res.status(410).json({ success: false, error: 'Deprecated. Use /api/v1/devices.' });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/yealink/provisions/:extensionId/download
   * Deprecated: configs are per-device now. Use /api/v1/devices/:deviceId/download.
   */
  static async download(req, res, next) {
    try {
      return res.status(410).json({ success: false, error: 'Deprecated. Use /api/v1/devices/:deviceId/download.' });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /provision/:mac.cfg
   * Public endpoint for Yealink phones to auto-provision (no auth).
   */
  static async publicProvision(req, res) {
    const rawMac = validateMac(req.params.mac || '');
    const remoteIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || '';

    try {
      if (!rawMac) {
        return res.status(404).send('');
      }

      const device = await Device.findByMac(rawMac);
      if (!device) {
        logger.warn({ mac: rawMac }, 'Provision request for unknown MAC');
        return res.status(404).send('');
      }

      const fallbackContext = !device.accountId && device.userId
        ? await User.getAuthContext(device.userId)
        : null;
      const accountId = device.accountId || fallbackContext?.accountId || null;
      if (!accountId) {
        logger.error({ mac: rawMac, deviceId: device.id, userId: device.userId }, 'Provision request missing account context');
        return res.status(500).send('');
      }

      let platform = 'freepbx';
      try {
        const account = await Account.findById(accountId);
        platform = account?.pbxPlatform || 'freepbx';
      } catch { /* default freepbx */ }

      // Asterisk uses GLOBAL provision settings; FreePBX uses per-account settings.
      const provisionSettings = platform === 'asterisk'
        ? await GlobalSettings.getProvisionSettings()
        : await AccountSettings.getProvisionSettings(accountId);

      if (provisionSettings.enabled === false) {
        logger.warn({ mac: rawMac }, 'Provision server disabled for this user');
        DeviceProvisionLog.create({
          userId: device.userId,
          accountId,
          siteId: device.siteId || null,
          deviceId: device.id,
          mac: rawMac,
          remoteIp,
          status: 'disabled',
          extensions: [],
        }).catch(() => {});
        return res.status(404).send('');
      }

      const expectUser = provisionSettings.auth_username || '';
      const expectPass = provisionSettings.auth_password || '';

      if (expectUser || expectPass) {
        let authenticated = false;

        const authHeader = req.headers['authorization'] || '';
        if (authHeader.startsWith('Basic ')) {
          try {
            const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
            const colonIdx = decoded.indexOf(':');
            const sentUser = colonIdx >= 0 ? decoded.slice(0, colonIdx) : '';
            const sentPass = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : decoded;
            const userOk = !expectUser || sentUser === expectUser;
            const passOk = !expectPass || sentPass === expectPass;
            if (userOk && passOk) authenticated = true;
          } catch {}
        }

        if (!authenticated) {
          const sentCredentials = authHeader.startsWith('Basic ');
          if (sentCredentials) {
            logger.warn({ mac: rawMac }, 'Provision auth failed');
            DeviceProvisionLog.create({
              userId: device.userId,
              accountId,
              siteId: device.siteId || null,
              deviceId: device.id,
              mac: rawMac,
              remoteIp,
              status: 'auth_failed',
              extensions: [],
            }).catch(() => {});
          }
          res.setHeader('WWW-Authenticate', 'Basic realm="Provisioning"');
          return res.status(401).send('');
        }
      }

      // Best-effort: capture device model from User-Agent and persist on the provision record.
      // Yealink typically sends something like: "Yealink SIP-T54W 96.86.0.130"
      try {
        const ua = String(req.headers['user-agent'] || '').trim();
        const m = ua.match(/\b(Yealink\s+SIP-[A-Za-z0-9\-]+)\b/i);
        const model = m?.[1] ? m[1].replace(/\s+/g, ' ').trim() : '';
        if (model && !device.model) {
          Device.update(device.userId, device.id, { model }).catch(() => {});
        }
      } catch {}

      // --- Asterisk path: creds from the Asterisk DB, host from the tenant domain ---
      if (platform === 'asterisk') {
        const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
        if (!tenant) {
          logger.error({ mac: rawMac, accountId }, 'Provision request for Asterisk account with no active tenant');
          DeviceProvisionLog.create({
            userId: device.userId, accountId, siteId: device.siteId || null,
            deviceId: device.id, mac: rawMac, remoteIp, status: 'error', extensions: [],
          }).catch(() => {});
          return res.status(500).send('');
        }

        const asteriskAssignments = await DeviceExtension.listByDevice(accountId, device.id);
        const assignedExtensions = await buildAsteriskYealinkAccounts(tenant, asteriskAssignments);
        const timezone = await Site.resolveTimezone(accountId, device.siteId);
        const cfg = YealinkProvisionService.generateForDevice({
          device, assignedExtensions, provisionSettings, timezone, sipHost: tenant.domain,
        });

        DeviceProvisionLog.create({
          userId: device.userId, accountId, siteId: device.siteId || null,
          deviceId: device.id, mac: rawMac, remoteIp, status: 'success',
          extensions: asteriskAssignments.map((a) => a.extNumber),
        }).catch(() => {});

        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        return res.send(cfg);
      }

      // --- FreePBX path (unchanged) ---
      const freepbxSettings = await AccountSettings.getFreepbxSettings(accountId);
      if (!freepbxSettings) {
        logger.error({ mac: rawMac, userId: device.userId }, 'No FreePBX settings for provision user');
        DeviceProvisionLog.create({
          userId: device.userId,
          accountId,
          siteId: device.siteId || null,
          deviceId: device.id,
          mac: rawMac,
          remoteIp,
          status: 'error',
          extensions: [],
        }).catch(() => {});
        return res.status(500).send('');
      }

      const assignments = await DeviceExtension.listByDevice(accountId, device.id);
      const extensionMetaByNumber = await ExtensionDisplayNameService.listByAccount(accountId);
      const pbxList = await FreepbxGraphqlService.fetchAllExtensions(freepbxSettings);
      const pbxMap = new Map((pbxList?.extensions || []).map((e) => [String(e.extensionId), e]));

      const assignedExtensions = assignments
        .map((a) => {
          const e = pbxMap.get(String(a.extNumber));
          if (!e) return null;
          const meta = extensionMetaByNumber.get(String(a.extNumber));
          return {
            extNumber: String(a.extNumber),
            accountIndex: a.accountIndex,
            name: meta?.displayName || e.name,
            assignedUserName: meta?.assignedUserName || '',
            type: meta?.type || 'user',
            outboundCid: e.outboundCid || '',
            sipSecret: e.extPassword || '',
          };
        })
        .filter(Boolean);

      const timezone = await Site.resolveTimezone(accountId, device.siteId);

      const cfg = YealinkProvisionService.generateForDevice({
        device,
        assignedExtensions,
        freepbxSettings,
        provisionSettings,
        timezone,
      });

      DeviceProvisionLog.create({
        userId: device.userId,
        accountId,
        siteId: device.siteId || null,
        deviceId: device.id,
        mac: rawMac,
        remoteIp,
        status: 'success',
        extensions: assignments.map((a) => a.extNumber),
      }).catch(() => {});

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(cfg);
    } catch (err) {
      logger.error({ err, mac: req.params.mac }, 'Public provision request failed');
      res.status(500).send('');
    }
  }
}
