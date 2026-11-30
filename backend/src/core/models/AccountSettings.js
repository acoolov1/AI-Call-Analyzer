import { query } from '../../config/database.js';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';

const ENCRYPTED_FREEPBX_FIELDS = [
  'ssh_password',
  'ssh_private_key',
  'ssh_passphrase',
  'mysql_password',
  'graphql_client_secret',
  'password',
  // Webphone (WebRTC) dedicated-extension SIP secret, used by the browser dialer to register.
  'webphone_sip_secret',
];

function looksEncrypted(value) {
  if (typeof value !== 'string' || !value) return false;
  const parts = value.split(':');
  return parts.length === 3 && parts.every((p) => p && /^[A-Za-z0-9+/=_-]+$/.test(p));
}

function decryptFreepbxSecrets(settings) {
  if (!settings || typeof settings !== 'object') return settings;
  const out = { ...settings };
  for (const field of ENCRYPTED_FREEPBX_FIELDS) {
    if (out[field] && looksEncrypted(out[field])) {
      try {
        out[field] = decryptSecret(out[field]);
      } catch {
        // Keep stored value if decryption fails.
      }
    }
  }
  return out;
}

function encryptFreepbxSecrets(settings) {
  if (!settings || typeof settings !== 'object') return settings;
  const out = { ...settings };
  for (const field of ENCRYPTED_FREEPBX_FIELDS) {
    if (out[field] && typeof out[field] === 'string' && !looksEncrypted(out[field])) {
      out[field] = encryptSecret(out[field]);
    }
  }
  return out;
}

function mapRow(row) {
  if (!row) return null;
  return {
    accountId: row.id,
    accountName: row.name || '',
    freepbxSettings: decryptFreepbxSecrets(row.freepbx_settings || {}),
    twilioSettings: row.twilio_settings || {},
    openaiSettings: row.openai_settings || {},
    provisionSettings: row.provision_settings || {},
    billingSettings: row.billing_settings || {},
  };
}

export class AccountSettings {
  static async getByAccountId(accountId) {
    if (!accountId) return null;
    const result = await query(
      `SELECT id, name, freepbx_settings, twilio_settings, openai_settings, provision_settings, billing_settings
       FROM accounts WHERE id = $1 LIMIT 1`,
      [accountId]
    );
    return result.rows.length ? mapRow(result.rows[0]) : null;
  }

  static async getFreepbxSettings(accountId) {
    const settings = await this.getByAccountId(accountId);
    return settings?.freepbxSettings || {};
  }

  static async getProvisionSettings(accountId) {
    const settings = await this.getByAccountId(accountId);
    return settings?.provisionSettings || {};
  }

  static async getTwilioSettings(accountId) {
    const settings = await this.getByAccountId(accountId);
    return settings?.twilioSettings || {};
  }

  static async getBillingSettings(accountId) {
    const settings = await this.getByAccountId(accountId);
    return settings?.billingSettings || {};
  }

  static async getOpenaiSettings(accountId) {
    const settings = await this.getByAccountId(accountId);
    return settings?.openaiSettings || {};
  }

  static async mergeFreepbxSettings(accountId, partial) {
    if (!accountId) return null;
    const safe = partial && typeof partial === 'object' ? { ...partial } : {};
    const current = await this.getFreepbxSettings(accountId);
    const merged = { ...current, ...safe };
    return this.upsert(accountId, { freepbxSettings: merged });
  }

  static async upsert(accountId, patch = {}) {
    if (!accountId) return null;
    const current = await this.getByAccountId(accountId);

    const nextFreepbxSettings = patch.freepbxSettings !== undefined
      ? encryptFreepbxSecrets(patch.freepbxSettings || {})
      : encryptFreepbxSecrets(current?.freepbxSettings || {});
    const nextTwilioSettings = patch.twilioSettings !== undefined
      ? (patch.twilioSettings || {})
      : (current?.twilioSettings || {});
    const nextOpenaiSettings = patch.openaiSettings !== undefined
      ? (patch.openaiSettings || {})
      : (current?.openaiSettings || {});
    const nextProvisionSettings = patch.provisionSettings !== undefined
      ? (patch.provisionSettings || {})
      : (current?.provisionSettings || {});

    const result = await query(
      `UPDATE accounts
       SET freepbx_settings   = $2::jsonb,
           twilio_settings    = $3::jsonb,
           openai_settings    = $4::jsonb,
           provision_settings = $5::jsonb,
           updated_at         = NOW()
       WHERE id = $1
       RETURNING id, freepbx_settings, twilio_settings, openai_settings, provision_settings`,
      [
        accountId,
        JSON.stringify(nextFreepbxSettings),
        JSON.stringify(nextTwilioSettings),
        JSON.stringify(nextOpenaiSettings),
        JSON.stringify(nextProvisionSettings),
      ]
    );
    return result.rows.length ? mapRow(result.rows[0]) : null;
  }
}
