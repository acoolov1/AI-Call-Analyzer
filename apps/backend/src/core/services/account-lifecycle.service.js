import { getPool } from '../../config/database.ts';
import { Account } from '../models/Account.js';
import { logger } from '../../utils/logger.ts';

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

  /**
   * Permanently delete an account. People who belong only to this account are deleted;
   * people who also belong to other accounts just lose this membership, and their default
   * and active account move to one they still belong to.
   */
  static async deleteAccount(accountId, { deletedByUserId = null } = {}) {
    const account = await Account.findById(accountId);

    // asterisk.tenants.account_id is ON DELETE RESTRICT, so the tenant goes first. The on-box
    // teardown is best-effort; this only throws when the tenant row itself can't be removed,
    // which aborts the delete instead of orphaning a live tenant.
    await deprovisionAsteriskTenantForAccount(accountId);

    const client = await getPool().connect();
    let deletedCounts;
    try {
      await client.query('BEGIN');

      const members = await client.query(
        `SELECT m.user_id,
                EXISTS (
                  SELECT 1 FROM user_account_memberships other
                  WHERE other.user_id = m.user_id AND other.account_id <> m.account_id
                ) AS has_other_accounts
         FROM user_account_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.account_id = $1
           AND u.role NOT IN ('super_admin', 'admin')`,
        [accountId]
      );
      const deleteUserIds = members.rows.filter((row) => !row.has_other_accounts).map((row) => row.user_id);
      const keepUserIds = members.rows.filter((row) => row.has_other_accounts).map((row) => row.user_id);

      if (keepUserIds.length > 0) {
        await client.query(
          `UPDATE user_account_memberships m
           SET is_default = true, updated_at = NOW()
           FROM (
             SELECT DISTINCT ON (other.user_id) other.user_id, other.account_id
             FROM user_account_memberships other
             JOIN accounts a ON a.id = other.account_id
             WHERE other.user_id = ANY($2::uuid[]) AND other.account_id <> $1
             ORDER BY other.user_id, a.name
           ) pick
           WHERE m.user_id = pick.user_id
             AND m.account_id = pick.account_id
             AND EXISTS (
               SELECT 1 FROM user_account_memberships gone
               WHERE gone.user_id = m.user_id AND gone.account_id = $1 AND gone.is_default
             )`,
          [accountId, keepUserIds]
        );
        await client.query(
          `UPDATE users u
           SET account_id = m.account_id,
               site_id = COALESCE(m.site_id, (
                 SELECT s.id FROM sites s
                 WHERE s.account_id = m.account_id
                 ORDER BY s.is_primary DESC, s.created_at ASC
                 LIMIT 1
               )),
               role = m.role,
               updated_at = NOW()
           FROM user_account_memberships m
           WHERE u.id = ANY($2::uuid[])
             AND u.account_id = $1
             AND m.user_id = u.id
             AND m.is_default
             AND m.account_id <> $1`,
          [accountId, keepUserIds]
        );
      }

      deletedCounts = { membersKept: keepUserIds.length };
      const deletionSteps = [
        ['deviceProvisionLogs', 'DELETE FROM device_provision_logs WHERE account_id = $1', [accountId]],
        ['deviceExtensions', 'DELETE FROM device_extensions WHERE account_id = $1', [accountId]],
        ['devices', 'DELETE FROM asterisk.hardware_devices WHERE account_id = $1', [accountId]],
        ['extensionsUnassigned', 'UPDATE asterisk.extensions SET assigned_user_id = NULL, updated_at = NOW() WHERE assigned_user_id = ANY($1::uuid[])', [deleteUserIds]],
        ['users', 'DELETE FROM users WHERE id = ANY($1::uuid[])', [deleteUserIds]],
        ['accounts', 'DELETE FROM accounts WHERE id = $1', [accountId]],
      ];
      for (const [key, sql, params] of deletionSteps) {
        const result = await client.query(sql, params);
        deletedCounts[key] = result.rowCount || 0;
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    logger.info({ accountId, accountName: account.name, deletedByUserId, deletedCounts }, 'Account deleted');
    return { accountId, accountName: account.name, deletedCounts };
  }
}
