import { query } from '../../config/database.js';

function mapRow(row) {
  if (!row) return null;
  return {
    siteId: row.site_id,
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
    const nextOpenaiSettings = patch.openaiSettings !== undefined
      ? (patch.openaiSettings || {})
      : (current?.openaiSettings || {});
    const nextProvisionSettings = patch.provisionSettings !== undefined
      ? (patch.provisionSettings || {})
      : (current?.provisionSettings || {});

    const result = await query(
      `INSERT INTO site_settings (
         site_id, openai_settings, provision_settings, created_at, updated_at
       ) VALUES (
         $1, $2::jsonb, $3::jsonb, NOW(), NOW()
       )
       ON CONFLICT (site_id) DO UPDATE SET
         openai_settings = EXCLUDED.openai_settings,
         provision_settings = EXCLUDED.provision_settings,
         updated_at = NOW()
       RETURNING *`,
      [
        siteId,
        JSON.stringify(nextOpenaiSettings),
        JSON.stringify(nextProvisionSettings),
      ]
    );
    return mapRow(result.rows[0]);
  }
}
