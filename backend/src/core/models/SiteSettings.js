import { query } from '../../config/database.js';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';

const ENCRYPTED_FREEPBX_FIELDS = [
  'ssh_password',
  'ssh_private_key',
  'ssh_passphrase',
  'mysql_password',
  'graphql_client_secret',
  'password',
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
        // Keep the stored value if decryption fails.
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
    siteId: row.site_id,
    freepbxSettings: decryptFreepbxSecrets(row.freepbx_settings || {}),
    twilioSettings: row.twilio_settings || {},
    openaiSettings: row.openai_settings || {},
    provisionSettings: row.provision_settings || {},
    createdAt: row.created_at ? row.created_at.toISOString() : null,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
  };
}

export class SiteSettings {
  static async getBySiteId(siteId) {
    if (!siteId) return null;
    const result = await query('SELECT * FROM site_settings WHERE site_id = $1 LIMIT 1', [siteId]);
    return result.rows.length ? mapRow(result.rows[0]) : null;
  }

  static async upsert(siteId, patch = {}) {
    if (!siteId) return null;
    const current = await this.getBySiteId(siteId);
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
      `INSERT INTO site_settings (
         site_id, freepbx_settings, twilio_settings, openai_settings, provision_settings, created_at, updated_at
       ) VALUES (
         $1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, NOW(), NOW()
       )
       ON CONFLICT (site_id) DO UPDATE SET
         freepbx_settings = EXCLUDED.freepbx_settings,
         twilio_settings = EXCLUDED.twilio_settings,
         openai_settings = EXCLUDED.openai_settings,
         provision_settings = EXCLUDED.provision_settings,
         updated_at = NOW()
       RETURNING *`,
      [
        siteId,
        JSON.stringify(nextFreepbxSettings),
        JSON.stringify(nextTwilioSettings),
        JSON.stringify(nextOpenaiSettings),
        JSON.stringify(nextProvisionSettings),
      ]
    );
    return mapRow(result.rows[0]);
  }
}

