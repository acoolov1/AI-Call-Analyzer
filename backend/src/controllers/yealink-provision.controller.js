import { Extension } from '../models/Extension.js';
import { YealinkProvisionService } from '../services/yealink-provision.service.js';
import { FreepbxToolingExtensionsService } from '../services/freepbx-tooling-extensions.service.js';
import { User } from '../models/User.js';
import { ProvisionLog } from '../models/ProvisionLog.js';
import { logger } from '../utils/logger.js';

const MAC_REGEX = /^[0-9a-f]{12}$/i;

function validateMac(raw) {
  if (!raw) return null;
  const cleaned = raw.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  return MAC_REGEX.test(cleaned) ? cleaned : null;
}

export class YealinkProvisionController {
  /**
   * GET /api/v1/yealink/provisions
   * List all provision records for the current user.
   */
  static async list(req, res, next) {
    try {
      const userId = req.user.id;
      const provisions = await Extension.findProvisionsByUser(userId);
      res.json({ success: true, provisions });
    } catch (err) {
      next(err);
    }
  }

  static async listLogs(req, res, next) {
    try {
      const userId = req.user.id;
      const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
      const offset = parseInt(req.query.offset, 10) || 0;
      const [logs, total] = await Promise.all([
        ProvisionLog.findByUser(userId, { limit, offset }),
        ProvisionLog.countByUser(userId),
      ]);
      res.json({ success: true, logs, total });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/yealink/provisions
   * Create or update a provision record (upsert by user_id + extension_id).
   */
  static async upsert(req, res, next) {
    try {
      const userId = req.user.id;
      const { extensionId, macAddress, sipPort, transportType, lineKeys, webPassword } = req.body;

      if (!extensionId) {
        return res.status(400).json({ error: 'extensionId is required' });
      }

      const mac = validateMac(macAddress);
      if (!mac) {
        return res.status(400).json({ error: 'Invalid MAC address. Must be 12 hex characters (e.g. aabbccddeeff).' });
      }

      const existing = await Extension.findByUserAndExtension(userId, extensionId);
      const provisionSettings = await User.getProvisionSettingsRaw(userId);

      const psDefaultPort = Number(provisionSettings.default_sip_port) || 5060;
      const psDefaultTransport = [0, 1, 2].includes(Number(provisionSettings.default_transport))
        ? Number(provisionSettings.default_transport)
        : 0;

      const existingMac = String(existing?.macAddress || '').trim().toLowerCase();
      const isProvisioned = Boolean(existingMac);
      const isMacChanged = isProvisioned && existingMac !== mac;

      // Important:
      // - Every extension now has a DB row (from PBX cache), so sip_port/transport_type can be present even when
      //   the extension was never provisioned (table defaults like 5060/UDP).
      // - When NOT provisioned yet (no MAC) or when MAC changes, use provision-settings defaults unless explicitly overridden.
      // - When already provisioned and MAC unchanged, preserve per-extension values unless explicitly overridden.
      const resolvedPort = sipPort !== undefined
        ? (Number(sipPort) || 5060)
        : (!isProvisioned || isMacChanged ? psDefaultPort : (existing?.sipPort || psDefaultPort));

      const resolvedTransport = transportType !== undefined
        ? ([0, 1, 2].includes(Number(transportType)) ? Number(transportType) : 0)
        : (!isProvisioned || isMacChanged ? psDefaultTransport : (existing?.transportType ?? psDefaultTransport));

      let resolvedWebPassword;
      if (webPassword !== undefined) {
        resolvedWebPassword = webPassword || null;
      } else {
        resolvedWebPassword = existing?.webPassword ?? null;
      }

      const resolvedLineKeys = Array.isArray(lineKeys) ? lineKeys : (existing?.lineKeys ?? undefined);

      const provision = await Extension.upsertProvision(userId, {
        extensionId,
        macAddress: mac,
        sipPort: resolvedPort,
        transportType: resolvedTransport,
        lineKeys: resolvedLineKeys,
        webPassword: resolvedWebPassword,
      });

      res.json({ success: true, provision });
    } catch (err) {
      if (err.code === '23505' && err.constraint?.includes('mac_address')) {
        return res.status(409).json({ error: 'This MAC address is already assigned to another extension.' });
      }
      next(err);
    }
  }

  /**
   * DELETE /api/v1/yealink/provisions/:extensionId
   * Remove a provision record by extension ID.
   */
  static async remove(req, res, next) {
    try {
      const userId = req.user.id;
      const { extensionId } = req.params;
      const cleared = await Extension.clearProvision(userId, extensionId);
      if (!cleared) {
        return res.status(404).json({ error: 'Provision record not found.' });
      }
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/yealink/provisions/:extensionId/download
   * Generate and download the .cfg file for an extension.
   */
  static async download(req, res, next) {
    try {
      const userId = req.user.id;
      const { extensionId } = req.params;

      const provision = await Extension.findByUserAndExtension(userId, extensionId);
      if (!provision?.macAddress) {
        return res.status(404).json({ error: 'No provision record found for this extension.' });
      }

      const freepbxSettings = await User.getFreePbxSettingsRaw(userId);
      if (!freepbxSettings) {
        return res.status(400).json({ error: 'FreePBX settings not configured.' });
      }

      const provisionSettings = await User.getProvisionSettingsRaw(userId);

      const extension = await FreepbxToolingExtensionsService.getExtension(freepbxSettings, extensionId);

      const cfg = YealinkProvisionService.generate({
        extension,
        provision,
        freepbxSettings,
        provisionSettings,
      });

      const filename = `${provision.macAddress}.cfg`;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(cfg);
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /provision/:mac.cfg
   * Public endpoint for Yealink phones to auto-provision (no auth).
   */
  static async publicProvision(req, res) {
    const rawMac = (req.params.mac || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
    const remoteIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || '';

    try {
      if (!MAC_REGEX.test(rawMac)) {
        return res.status(404).send('');
      }

      const provision = await Extension.findByMac(rawMac);
      if (!provision) {
        logger.warn({ mac: rawMac }, 'Provision request for unknown MAC');
        return res.status(404).send('');
      }

      const provisionSettings = await User.getProvisionSettingsRaw(provision.userId);

      if (provisionSettings.enabled === false) {
        logger.warn({ mac: rawMac }, 'Provision server disabled for this user');
        ProvisionLog.create({ userId: provision.userId, macAddress: rawMac, extensionId: provision.extensionId, remoteIp, status: 'disabled' }).catch(() => {});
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
            ProvisionLog.create({ userId: provision.userId, macAddress: rawMac, extensionId: provision.extensionId, remoteIp, status: 'auth_failed' }).catch(() => {});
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
        if (model) {
          Extension.upsertProvision(provision.userId, {
            extensionId: provision.extensionId,
            macAddress: provision.macAddress,
            sipPort: provision.sipPort,
            transportType: provision.transportType,
            lineKeys: provision.lineKeys,
            webPassword: provision.webPassword,
            deviceModel: model,
          }).catch(() => {});
        }
      } catch {}

      const freepbxSettings = await User.getFreePbxSettingsRaw(provision.userId);
      if (!freepbxSettings) {
        logger.error({ mac: rawMac, userId: provision.userId }, 'No FreePBX settings for provision user');
        ProvisionLog.create({ userId: provision.userId, macAddress: rawMac, extensionId: provision.extensionId, remoteIp, status: 'error' }).catch(() => {});
        return res.status(500).send('');
      }

      const extension = await FreepbxToolingExtensionsService.getExtension(freepbxSettings, provision.extensionId);

      const cfg = YealinkProvisionService.generate({
        extension,
        provision,
        freepbxSettings,
        provisionSettings,
      });

      ProvisionLog.create({ userId: provision.userId, macAddress: rawMac, extensionId: provision.extensionId, remoteIp, status: 'success' }).catch(() => {});

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(cfg);
    } catch (err) {
      logger.error({ err, mac: req.params.mac }, 'Public provision request failed');
      res.status(500).send('');
    }
  }
}
