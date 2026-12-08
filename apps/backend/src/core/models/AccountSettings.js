import { query } from '../../config/database.ts';

function mapRow(row) {
  if (!row) return null;
  return {
    accountId: row.id,
    accountName: row.name || '',
    provisionSettings: row.provision_settings || {},
    billingSettings: row.billing_settings || {},
  };
}

export class AccountSettings {
  static async getByAccountId(accountId) {
    if (!accountId) return null;
    const result = await query(
      `SELECT id, name, provision_settings, billing_settings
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

  static async upsert(accountId, patch = {}) {
    if (!accountId) return null;
    if (patch.provisionSettings === undefined) return this.getByAccountId(accountId);

    const result = await query(
      `UPDATE accounts
       SET provision_settings = $2::jsonb,
           updated_at         = NOW()
       WHERE id = $1
       RETURNING id, name, provision_settings, billing_settings`,
      [accountId, JSON.stringify(patch.provisionSettings || {})]
    );
    return result.rows.length ? mapRow(result.rows[0]) : null;
  }
}
