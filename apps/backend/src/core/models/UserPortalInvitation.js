import { query } from '../../config/database.ts';

function mapRow(row) {
  if (!row) return null;
  const acceptedAt = row.accepted_at ? row.accepted_at.toISOString() : null;
  const lastSentAt = row.last_sent_at ? row.last_sent_at.toISOString() : null;
  const expiresAt = row.expires_at ? row.expires_at.toISOString() : null;

  return {
    id: row.id,
    userId: row.user_id,
    accountId: row.account_id || null,
    email: row.email || '',
    sendCount: Number.parseInt(String(row.send_count ?? 0), 10) || 0,
    lastSentAt,
    acceptedAt,
    expiresAt,
    createdByUserId: row.created_by_user_id || null,
    createdAt: row.created_at ? row.created_at.toISOString() : null,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    inviteState: acceptedAt
      ? 'accepted'
      : lastSentAt
        ? 'invited_pending'
        : 'not_invited',
  };
}

export class UserPortalInvitation {
  static mapRow(row) {
    return mapRow(row);
  }

  static async findByUserId(userId) {
    const result = await query(
      `SELECT *
       FROM user_portal_invitations
       WHERE user_id = $1
       LIMIT 1`,
      [userId]
    );
    return mapRow(result.rows[0] || null);
  }

  static async listByUserIds(userIds = []) {
    const ids = Array.isArray(userIds)
      ? userIds.map((id) => String(id || '').trim()).filter(Boolean)
      : [];
    if (ids.length === 0) {
      return new Map();
    }

    const result = await query(
      `SELECT *
       FROM user_portal_invitations
       WHERE user_id = ANY($1::uuid[])`,
      [ids]
    );

    return new Map(result.rows.map((row) => [row.user_id, mapRow(row)]));
  }

  static async upsert({
    userId,
    accountId = null,
    email,
    createdByUserId = null,
    acceptedAt,
    lastSentAt,
    expiresAt,
    incrementSendCount = false,
  }) {
    const result = await query(
      `INSERT INTO user_portal_invitations (
         user_id,
         account_id,
         email,
         send_count,
         last_sent_at,
         accepted_at,
         expires_at,
         created_by_user_id,
         created_at,
         updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW()
       )
       ON CONFLICT (user_id) DO UPDATE SET
         account_id = EXCLUDED.account_id,
         email = EXCLUDED.email,
         send_count = CASE
           WHEN $9::boolean THEN user_portal_invitations.send_count + 1
           ELSE user_portal_invitations.send_count
         END,
         last_sent_at = COALESCE(EXCLUDED.last_sent_at, user_portal_invitations.last_sent_at),
         accepted_at = COALESCE(EXCLUDED.accepted_at, user_portal_invitations.accepted_at),
         expires_at = COALESCE(EXCLUDED.expires_at, user_portal_invitations.expires_at),
         created_by_user_id = COALESCE(EXCLUDED.created_by_user_id, user_portal_invitations.created_by_user_id),
         updated_at = NOW()
       RETURNING *`,
      [
        userId,
        accountId,
        email,
        incrementSendCount ? 1 : 0,
        lastSentAt || null,
        acceptedAt || null,
        expiresAt || null,
        createdByUserId,
        incrementSendCount,
      ]
    );

    return mapRow(result.rows[0] || null);
  }

  static async markAcceptedByEmail(email) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) return null;

    const result = await query(
      `UPDATE user_portal_invitations
       SET accepted_at = COALESCE(accepted_at, NOW()),
           updated_at = NOW()
       WHERE LOWER(email) = $1
       RETURNING *`,
      [normalizedEmail]
    );

    return mapRow(result.rows[0] || null);
  }

  /** Withdraw an invite to this account that hasn't been accepted yet. */
  static async withdrawPending(userId, accountId) {
    await query(
      `DELETE FROM user_portal_invitations
       WHERE user_id = $1 AND account_id = $2 AND accepted_at IS NULL`,
      [userId, accountId]
    );
  }
}
