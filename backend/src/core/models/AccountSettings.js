import { query } from '../../config/database.js';

function mapRow(row) {
  if (!row) return null;
  return {
    accountId: row.id,
    accountName: row.name || '',
    openaiSettings: row.openai_settings || {},
    provisionSettings: row.provision_settings || {},
    billingSettings: row.billing_settings || {},
  };
}

export class AccountSettings {
  static async getByAccountId(accountId) {
    if (!accountId) return null;
    const result = await query(
      `SELECT id, name, openai_settings, provision_settings, billing_settings
       FROM accounts WHERE id = $1 LIMIT 1`,
      [accountId]
    );
    return result.rows.length ? mapRow(result.rows[0]) : null;
  }

  static async getProvisionSettings(accountId) {
    const settings = await this.getByAccountId(accountId);
    return settings?.provisionSettings || {};
  }

  static async getBillingSettings(accountId) {
    const settings = await this.getByAccountId(accountId);
    return settings?.billingSettings || {};
  }

  static async getOpenaiSettings(accountId) {
    const settings = await this.getByAccountId(accountId);
    return settings?.openaiSettings || {};
  }

  static async upsert(accountId, patch = {}) {
    if (!accountId) return null;
    const current = await this.getByAccountId(accountId);

    const nextOpenaiSettings = patch.openaiSettings !== undefined
      ? (patch.openaiSettings || {})
      : (current?.openaiSettings || {});
    const nextProvisionSettings = patch.provisionSettings !== undefined
      ? (patch.provisionSettings || {})
      : (current?.provisionSettings || {});

    const result = await query(
      `UPDATE accounts
       SET openai_settings    = $2::jsonb,
           provision_settings = $3::jsonb,
           updated_at         = NOW()
       WHERE id = $1
       RETURNING id, openai_settings, provision_settings`,
      [
        accountId,
        JSON.stringify(nextOpenaiSettings),
        JSON.stringify(nextProvisionSettings),
      ]
    );
    return result.rows.length ? mapRow(result.rows[0]) : null;
  }
}
