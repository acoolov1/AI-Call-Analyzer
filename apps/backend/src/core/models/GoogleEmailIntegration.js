import { query } from '../../config/database.ts';

function mapRow(row) {
  if (!row) return null;

  return {
    id: row.id,
    provider: row.provider,
    emailAddress: row.email_address,
    refreshTokenEncrypted: row.refresh_token_encrypted,
    scopes: row.scopes || '',
    connectedByUserId: row.connected_by_user_id || null,
    createdAt: row.created_at ? row.created_at.toISOString() : null,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
  };
}

export class GoogleEmailIntegration {
  static async getIntegration() {
    const result = await query(
      `SELECT id, provider, email_address, refresh_token_encrypted, scopes,
              connected_by_user_id, created_at, updated_at
       FROM google_email_integrations
       WHERE provider = 'google'
       LIMIT 1`
    );

    return result.rows.length ? mapRow(result.rows[0]) : null;
  }

  static async upsert({
    emailAddress,
    refreshTokenEncrypted,
    scopes,
    connectedByUserId,
  }) {
    const result = await query(
      `INSERT INTO google_email_integrations (
         provider,
         email_address,
         refresh_token_encrypted,
         scopes,
         connected_by_user_id,
         created_at,
         updated_at
       ) VALUES (
         'google',
         $1,
         $2,
         $3,
         $4,
         NOW(),
         NOW()
       )
       ON CONFLICT (provider)
       DO UPDATE SET
         email_address = EXCLUDED.email_address,
         refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
         scopes = EXCLUDED.scopes,
         connected_by_user_id = EXCLUDED.connected_by_user_id,
         updated_at = NOW()
       RETURNING id, provider, email_address, refresh_token_encrypted, scopes,
                 connected_by_user_id, created_at, updated_at`,
      [
        emailAddress,
        refreshTokenEncrypted,
        scopes || '',
        connectedByUserId || null,
      ]
    );

    return mapRow(result.rows[0]);
  }

  static async deleteIntegration() {
    const result = await query(
      `DELETE FROM google_email_integrations
       WHERE provider = 'google'
       RETURNING id`
    );

    return result.rowCount > 0;
  }
}
