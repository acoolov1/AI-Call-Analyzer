import { query } from '../../config/database.ts';
import { decryptSecret, encryptSecret } from '../../utils/crypto.ts';

/**
 * Instance-wide (global) settings, stored as a single row in `global_settings`.
 *
 * Currently holds the instance-wide phone-provisioning defaults (per-account overrides live
 * in AccountSettings.provisionSettings). The stored object uses the same
 * snake_case keys the config generators consume (sip_host, default_sip_port, ...), and the
 * two secret fields are encrypted at rest.
 */

const ROW_ID = 'default';
const ENCRYPTED_PROVISION_FIELDS = ['auth_password', 'default_web_password'];

function looksEncrypted(value) {
  if (typeof value !== 'string' || !value) return false;
  const parts = value.split(':');
  return parts.length === 3 && parts.every((p) => p && /^[A-Za-z0-9+/=_-]+$/.test(p));
}

function decryptProvision(settings) {
  if (!settings || typeof settings !== 'object') return {};
  const out = { ...settings };
  for (const field of ENCRYPTED_PROVISION_FIELDS) {
    if (out[field] && looksEncrypted(out[field])) {
      try { out[field] = decryptSecret(out[field]); } catch { /* keep stored */ }
    }
  }
  return out;
}

function encryptProvision(settings) {
  if (!settings || typeof settings !== 'object') return {};
  const out = { ...settings };
  for (const field of ENCRYPTED_PROVISION_FIELDS) {
    if (out[field] && typeof out[field] === 'string' && !looksEncrypted(out[field])) {
      out[field] = encryptSecret(out[field]);
    }
  }
  return out;
}

export class GlobalSettings {
  /** Global provision settings (snake_case), with secrets decrypted. */
  static async getProvisionSettings() {
    const res = await query('SELECT provision_settings FROM global_settings WHERE id = $1 LIMIT 1', [ROW_ID]);
    const raw = res.rows.length ? (res.rows[0].provision_settings || {}) : {};
    return decryptProvision(raw);
  }

  /** Persist global provision settings (snake_case). Secrets are encrypted at rest. */
  static async setProvisionSettings(snakeSettings) {
    const toStore = encryptProvision(snakeSettings || {});
    const res = await query(
      `INSERT INTO global_settings (id, provision_settings, created_at, updated_at)
       VALUES ($1, $2::jsonb, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE SET provision_settings = EXCLUDED.provision_settings, updated_at = NOW()
       RETURNING provision_settings`,
      [ROW_ID, JSON.stringify(toStore)]
    );
    return decryptProvision(res.rows[0].provision_settings || {});
  }

  /** Whether public self-service sign-up is open. Defaults to open when the row is missing. */
  static async getSignupsEnabled() {
    const res = await query('SELECT signups_enabled FROM global_settings WHERE id = $1 LIMIT 1', [ROW_ID]);
    return res.rows.length ? res.rows[0].signups_enabled !== false : true;
  }

  static async setSignupsEnabled(enabled) {
    const res = await query(
      `INSERT INTO global_settings (id, signups_enabled, created_at, updated_at)
       VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE SET signups_enabled = EXCLUDED.signups_enabled, updated_at = NOW()
       RETURNING signups_enabled`,
      [ROW_ID, Boolean(enabled)]
    );
    return res.rows[0].signups_enabled !== false;
  }
}
