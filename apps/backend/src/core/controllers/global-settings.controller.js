import { GlobalSettings } from '../models/GlobalSettings.js';
import { requirePermission } from '../../utils/require-permission.ts';
import { BadRequestError } from '../../utils/errors.ts';
import { logger } from '../../utils/logger.ts';

/** Map the stored snake_case provision settings to the camelCase shape the UI expects. */
function sanitizeProvisionForFrontend(raw) {
  if (!raw || typeof raw !== 'object') raw = {};
  return {
    enabled: raw.enabled !== false,
    sipHost: raw.sip_host || '',
    defaultSipPort: Number(raw.default_sip_port) || 5060,
    defaultTransport: [0, 1, 2].includes(raw.default_transport) ? raw.default_transport : 0,
    defaultLineKeys: Array.isArray(raw.default_line_keys) ? raw.default_line_keys : [true, false, false, false],
    defaultWebPassword: raw.default_web_password || '',
    voicemailCode: raw.voicemail_code || '*97',
    authUsername: raw.auth_username || '',
    authPassword: raw.auth_password || '',
    firmwareUrl: raw.firmware_url || '',
  };
}

/**
 * Global (instance-wide) provisioning settings. Gated by the same yealink_provision perms
 * (super admins always pass); secrets are encrypted at rest by the GlobalSettings model.
 */
export class GlobalSettingsController {
  /** GET /api/v1/yealink/global-provision-settings */
  static async getProvisionSettings(req, res, next) {
    try {
      await requirePermission(req, 'yealink_provision.view');
      const ps = await GlobalSettings.getProvisionSettings();
      res.json({ success: true, data: { provisionSettings: sanitizeProvisionForFrontend(ps) } });
    } catch (err) {
      next(err);
    }
  }

  /** PATCH /api/v1/yealink/global-provision-settings */
  static async saveProvisionSettings(req, res, next) {
    try {
      await requirePermission(req, 'yealink_provision.edit');
      const { provisionSettings } = req.body || {};
      const ps = provisionSettings && typeof provisionSettings === 'object' && !Array.isArray(provisionSettings)
        ? provisionSettings : {};

      const merged = { ...(await GlobalSettings.getProvisionSettings()) };
      if (ps.enabled !== undefined) merged.enabled = Boolean(ps.enabled);
      if (ps.sipHost !== undefined) merged.sip_host = String(ps.sipHost || '').trim();
      if (ps.defaultSipPort !== undefined) {
        const port = parseInt(ps.defaultSipPort, 10);
        merged.default_sip_port = (!isNaN(port) && port >= 1 && port <= 65535) ? port : 5060;
      }
      if (ps.defaultTransport !== undefined) {
        merged.default_transport = [0, 1, 2].includes(Number(ps.defaultTransport)) ? Number(ps.defaultTransport) : 0;
      }
      if (ps.defaultLineKeys !== undefined && Array.isArray(ps.defaultLineKeys)) {
        merged.default_line_keys = ps.defaultLineKeys.slice(0, 4).map(Boolean);
      }
      if (ps.defaultWebPassword !== undefined) merged.default_web_password = String(ps.defaultWebPassword || '');
      if (ps.voicemailCode !== undefined) merged.voicemail_code = String(ps.voicemailCode || '*97').trim();
      if (ps.authUsername !== undefined) merged.auth_username = String(ps.authUsername || '');
      if (ps.authPassword !== undefined) merged.auth_password = String(ps.authPassword || '');
      if (ps.firmwareUrl !== undefined) merged.firmware_url = String(ps.firmwareUrl || '').trim();

      const saved = await GlobalSettings.setProvisionSettings(merged);
      res.json({ success: true, data: { provisionSettings: sanitizeProvisionForFrontend(saved) } });
    } catch (err) {
      next(err);
    }
  }

  /** GET /api/v1/admin/signup-settings (super admin) */
  static async getSignupSettings(req, res, next) {
    try {
      res.json({ success: true, data: { signupsEnabled: await GlobalSettings.getSignupsEnabled() } });
    } catch (err) {
      next(err);
    }
  }

  /** PATCH /api/v1/admin/signup-settings (super admin) */
  static async updateSignupSettings(req, res, next) {
    try {
      const { signupsEnabled } = req.body || {};
      if (typeof signupsEnabled !== 'boolean') {
        throw new BadRequestError('signupsEnabled must be true or false');
      }
      const saved = await GlobalSettings.setSignupsEnabled(signupsEnabled);
      logger.info({ userId: req.user?.id, signupsEnabled: saved }, 'Public sign-ups toggled');
      res.json({ success: true, data: { signupsEnabled: saved } });
    } catch (err) {
      next(err);
    }
  }
}
