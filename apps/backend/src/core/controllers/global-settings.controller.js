import { SIP_TRANSPORTS, SIP_TRANSPORT_LABELS, isSipTransport } from '@wisecall/types/catalog';
import { GlobalSettings } from '../models/GlobalSettings.js';
import { isPort, phoneTransports } from '../services/sip-target.js';
import { requirePermission } from '../../utils/require-permission.ts';
import { BadRequestError } from '../../utils/errors.ts';
import { logger } from '../../utils/logger.ts';

/** Map the stored snake_case provision settings to the camelCase shape the UI expects. */
function sanitizeProvisionForFrontend(raw) {
  if (!raw || typeof raw !== 'object') raw = {};
  const { defaultTransport, ports } = phoneTransports(raw);
  return {
    enabled: raw.enabled !== false,
    sipHost: raw.sip_host || '',
    defaultTransport,
    sipPorts: ports,
    defaultLineKeys: Array.isArray(raw.default_line_keys) ? raw.default_line_keys : [true, false, false, false],
    defaultWebPassword: raw.default_web_password || '',
    voicemailCode: raw.voicemail_code || '*97',
    authUsername: raw.auth_username || '',
    authPassword: raw.auth_password || '',
    firmwareUrl: raw.firmware_url || '',
  };
}

/** Every transport's port from a request body, each 1-65535. */
function parseSipPorts(value) {
  const ports = {};
  for (const t of SIP_TRANSPORTS) {
    const port = Number(value?.[t]);
    if (!isPort(port)) throw new BadRequestError(`The ${SIP_TRANSPORT_LABELS[t]} port must be a number from 1 to 65535.`);
    ports[t] = port;
  }
  return ports;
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
      if (ps.defaultTransport !== undefined) {
        if (!isSipTransport(ps.defaultTransport)) throw new BadRequestError(`Default transport must be one of: ${SIP_TRANSPORTS.join(', ')}.`);
        merged.default_transport = ps.defaultTransport;
      }
      if (ps.sipPorts !== undefined) merged.sip_ports = parseSipPorts(ps.sipPorts);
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

  /**
   * GET /api/v1/yealink/phone-transports: each transport's port and the default, for any
   * signed-in user (the Extensions and Devices pages label their transport choices with it).
   */
  static async getPhoneTransports(req, res, next) {
    try {
      res.json({ success: true, data: phoneTransports(await GlobalSettings.getProvisionSettings()) });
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
