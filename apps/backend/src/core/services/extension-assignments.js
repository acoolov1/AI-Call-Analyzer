/**
 * Asterisk extensions reference users by id without a foreign key (the asterisk schema can
 * live in its own database), so removing a user or a membership must unassign their
 * extensions explicitly. Pass a transaction client to run inside the caller's transaction.
 *
 * @param {{ query: Function }} db - pool or transaction client
 * @param {string} userId
 * @param {{ accountId?: string | null }} [scope] - limit to the extensions of one account's tenant
 * @returns {Promise<number>} number of extensions unassigned
 */
export async function unassignUserExtensions(db, userId, { accountId = null } = {}) {
  const result = accountId
    ? await db.query(
        `UPDATE asterisk.extensions e
         SET assigned_user_id = NULL, updated_at = NOW()
         FROM asterisk.tenants t
         WHERE t.id = e.tenant_id
           AND t.account_id = $2
           AND e.assigned_user_id = $1`,
        [userId, accountId]
      )
    : await db.query(
        `UPDATE asterisk.extensions
         SET assigned_user_id = NULL, updated_at = NOW()
         WHERE assigned_user_id = $1`,
        [userId]
      );
  return result.rowCount || 0;
}
