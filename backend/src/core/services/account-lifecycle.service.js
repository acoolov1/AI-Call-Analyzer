import { getPool } from '../../config/database.js';
import { Account } from '../models/Account.js';
import { NotFoundError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';

/**
 * Tear down a Wisecall Asterisk tenant (on-box config + local `asterisk.tenants` row) for an
 * account, if one exists, BEFORE the core account row is deleted. The on-box teardown is
 * best-effort (swallowed inside `deprovisionTenant`), but the local row removal must succeed
 * so the account delete isn't blocked by the `tenants.account_id -> core.accounts` FK
 * (ON DELETE RESTRICT). A genuine DB failure here re-throws so the caller aborts the delete
 * rather than orphaning a live tenant. No-op when the Asterisk DB isn't configured or the
 * account has no tenant.
 */
async function deprovisionAsteriskTenantForAccount(accountId) {
  const { isAsteriskDbConfigured } = await import('../../pbx/asterisk/db.js');
  if (!isAsteriskDbConfigured()) return;

  const { AsteriskTenant } = await import('../../pbx/asterisk/tenant/tenant.model.js');
  const tenant = await AsteriskTenant.findByAccountId(accountId);
  if (!tenant) return;

  const { deprovisionTenant } = await import(
    '../../pbx/asterisk/tenant/tenant-provisioning.service.js'
  );
  await deprovisionTenant(tenant.id);
  logger.info(
    { accountId, tenantId: tenant.id, tenantCode: tenant.tenantCode },
    'Asterisk tenant deprovisioned ahead of account delete'
  );
}

export class AccountLifecycleService {
  static async setAccountStatus(accountId, status) {
    await Account.findById(accountId);
    await Account.update(accountId, { status });
    return Account.findAdminById(accountId);
  }

  static async deleteAccount(accountId, { deletedByUserId = null } = {}) {
    // Asterisk tenants have a FK (asterisk.tenants.account_id -> core.accounts ON DELETE
    // RESTRICT), so any tenant mapping MUST be torn down before the core account row is
    // deleted below. Do the on-box teardown + local tenant-row removal FIRST. On-box
    // teardown is best-effort (swallowed inside deprovisionTenant); this only throws on a
    // real DB failure to remove the mapping, in which case we abort rather than leave a
    // live tenant orphaned / blocked by the FK.
    await deprovisionAsteriskTenantForAccount(accountId);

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
