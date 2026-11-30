import { getPool } from '../../config/database.js';
import { Account } from '../models/Account.js';
import { NotFoundError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';

export class AccountLifecycleService {
  static async setAccountStatus(accountId, status) {
    await Account.findById(accountId);
    await Account.update(accountId, { status });
    return Account.findAdminById(accountId);
  }

  static async deleteAccount(accountId, { deletedByUserId = null } = {}) {
    const pool = getPool();
    const client = await pool.connect();

    let accountName = '';
    let memberAuthUsers = [];
    let deletedCounts = {};

    try {
      await client.query('BEGIN');

      const accountResult = await client.query(
        `SELECT id, name
         FROM accounts
         WHERE id = $1
         LIMIT 1`,
        [accountId]
      );
      if (accountResult.rows.length === 0) {
        throw new NotFoundError('Account');
      }

      accountName = accountResult.rows[0].name || 'Account';

      const membersResult = await client.query(
        `SELECT id, email, role
         FROM users
         WHERE account_id = $1
           AND role IN ('account_owner', 'account_admin', 'user')
         ORDER BY created_at ASC`,
        [accountId]
      );
      memberAuthUsers = membersResult.rows.map((row) => ({
        id: row.id,
        email: row.email || '',
        role: row.role || 'user',
      }));

      const deletionSteps = [
        ['calls', 'DELETE FROM interactions WHERE account_id = $1'],
        ['voicemailMessages', 'DELETE FROM voicemail_messages WHERE account_id = $1'],
        ['billingMonths', 'DELETE FROM billing_months WHERE account_id = $1'],
        ['deviceProvisionLogs', 'DELETE FROM device_provision_logs WHERE account_id = $1'],
        ['deviceExtensions', 'DELETE FROM device_extensions WHERE account_id = $1'],
        ['userExtensions', `DELETE FROM user_extensions ue USING extensions e WHERE ue.extension_id = e.id AND e.account_id = $1`],
        ['devices', 'DELETE FROM devices WHERE account_id = $1'],
        ['extensions', 'DELETE FROM extensions WHERE account_id = $1'],
        ['sites', 'DELETE FROM sites WHERE account_id = $1'],
        ['users', `DELETE FROM users WHERE account_id = $1 AND role IN ('account_owner', 'account_admin', 'user')`],
      ];

      for (const [key, sql] of deletionSteps) {
        const result = await client.query(sql, [accountId]);
        deletedCounts[key] = result.rowCount || 0;
      }

      const deleteAccountResult = await client.query(
        `DELETE FROM accounts
         WHERE id = $1
         RETURNING id`,
        [accountId]
      );
      if (deleteAccountResult.rowCount === 0) {
        throw new NotFoundError('Account');
      }

      deletedCounts.accounts = deleteAccountResult.rowCount || 0;

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    // Best-effort: tear down a Wisecall Asterisk tenant (local DB row + on-box config) when
    // one exists for this account. Non-fatal — the core account is already deleted.
    try {
      const { isAsteriskDbConfigured } = await import('../../pbx/asterisk/db.js');
      if (isAsteriskDbConfigured()) {
        const { AsteriskTenant } = await import('../../pbx/asterisk/tenant/tenant.model.js');
        const tenant = await AsteriskTenant.findByAccountId(accountId);
        if (tenant) {
          const { deprovisionTenant } = await import(
            '../../pbx/asterisk/tenant/tenant-provisioning.service.js'
          );
          await deprovisionTenant(tenant.id);
        }
      }
    } catch (tenantError) {
      logger.warn(
        { accountId, error: tenantError.message },
        'Account deleted but Asterisk tenant deprovision failed'
      );
    }

    // Members were already removed from public.users inside the transaction above; with
    // self-hosted auth there is no separate auth store to clean up.
    const authWarnings = [];

    logger.info(
      {
        accountId,
        accountName,
        deletedByUserId,
        deletedCounts,
        authWarningCount: authWarnings.length,
      },
      'Account deleted'
    );

    return {
      accountId,
      accountName,
      deletedCounts,
      deletedMemberCount: memberAuthUsers.length,
      authWarnings,
    };
  }
}
