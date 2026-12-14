import { query } from '../../config/database.ts';

function mapRow(row) {
  if (!row) return null;
  return {
    accountId: row.id,
    accountName: row.name || '',
    billingSettings: row.billing_settings || {},
  };
}

export class AccountSettings {
  static async getByAccountId(accountId) {
    if (!accountId) return null;
    const result = await query(
      `SELECT id, name, billing_settings
       FROM accounts WHERE id = $1 LIMIT 1`,
      [accountId]
    );
    return result.rows.length ? mapRow(result.rows[0]) : null;
  }
}
