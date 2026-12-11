import { ACCOUNT_ROLES } from '@wisecall/types/catalog';
import { query } from '../../config/database.ts';
import { BadRequestError, NotFoundError } from '../../utils/errors.ts';

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'site';
}

function normalizeTimezone(value, fallback = 'UTC') {
  const timezone = String(value || '').trim() || fallback;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
  } catch {
    throw new BadRequestError('Invalid timezone format. Please use a valid IANA timezone.');
  }
  return timezone;
}

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    accountId: row.account_id,
    name: row.name,
    slug: row.slug,
    status: row.status || 'active',
    isPrimary: row.is_primary === true,
    addressLine1: row.address_line1 || '',
    addressLine2: row.address_line2 || '',
    city: row.city || '',
    state: row.state || '',
    postalCode: row.postal_code || '',
    country: row.country || '',
    timezone: row.timezone || 'UTC',
    emergencyAddress: row.emergency_address || {},
    createdAt: row.created_at ? row.created_at.toISOString() : null,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    pbxEnabled: row.pbx_enabled === true,
    pbxHost: row.pbx_host || '',
    memberCount: Number.parseInt(String(row.member_count ?? 0), 10) || 0,
  };
}

async function generateUniqueSlug(accountId, base, excludeId = null) {
  const root = slugify(base);
  let candidate = root;
  let counter = 1;

  for (;;) {
    const result = await query(
      `SELECT id
       FROM sites
       WHERE account_id = $1
         AND slug = $2
         AND ($3::uuid IS NULL OR id <> $3::uuid)
       LIMIT 1`,
      [accountId, candidate, excludeId]
    );
    if (result.rows.length === 0) return candidate;
    counter += 1;
    candidate = `${root}-${counter}`;
  }
}

export class Site {
  static mapRow(row) {
    return mapRow(row);
  }

  static async findById(id) {
    const result = await query('SELECT * FROM sites WHERE id = $1 LIMIT 1', [id]);
    if (result.rows.length === 0) {
      throw new NotFoundError('Site');
    }
    return mapRow(result.rows[0]);
  }

  /** A site id from a request, checked to belong to the account. Empty means none. */
  static async requireInAccount(accountId, siteId) {
    if (!siteId) return null;
    const result = await query('SELECT id FROM sites WHERE id = $1 AND account_id = $2', [String(siteId), accountId]);
    if (!result.rows.length) throw new BadRequestError('The selected site does not belong to this account.');
    return result.rows[0].id;
  }

  static async findPrimaryByAccountId(accountId) {
    const result = await query(
      `SELECT *
       FROM sites
       WHERE account_id = $1
       ORDER BY is_primary DESC, created_at ASC
       LIMIT 1`,
      [accountId]
    );
    return result.rows.length ? mapRow(result.rows[0]) : null;
  }

  /**
   * Resolve the effective IANA timezone for a device: its own site first,
   * then the account's primary site, then UTC. Never throws.
   * @param {string} accountId
   * @param {string|null} siteId
   * @returns {Promise<string>} IANA timezone, e.g. "America/New_York".
   */
  static async resolveTimezone(accountId, siteId) {
    if (siteId) {
      try {
        const site = await this.findById(siteId);
        if (site?.timezone) return site.timezone;
      } catch {
        // Site missing/deleted — fall through to the account's primary site.
      }
    }
    if (accountId) {
      try {
        const primary = await this.findPrimaryByAccountId(accountId);
        if (primary?.timezone) return primary.timezone;
      } catch {
        // Ignore and default to UTC.
      }
    }
    return 'UTC';
  }

  static async listByAccountId(accountId) {
    const result = await query(
      `SELECT
        s.*,
        COALESCE(member_counts.member_count, 0) AS member_count
       FROM sites s
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS member_count
         FROM user_account_memberships m
         WHERE m.site_id = s.id
           AND m.role = ANY($2::text[])
       ) member_counts ON TRUE
       WHERE s.account_id = $1
       ORDER BY s.is_primary DESC, s.created_at ASC`,
      [accountId, ACCOUNT_ROLES]
    );
    return result.rows.map(mapRow);
  }

  static async create(data = {}) {
    const accountId = data.accountId;
    if (!accountId) {
      throw new Error('accountId is required');
    }
    const name = String(data.name || '').trim() || 'Main';
    const timezone = normalizeTimezone(data.timezone, 'UTC');
    const slug = await generateUniqueSlug(accountId, data.slug || name);
    const hasExistingSitesResult = await query(
      'SELECT COUNT(*)::int AS count FROM sites WHERE account_id = $1',
      [accountId]
    );
    const hasExistingSites = (Number.parseInt(String(hasExistingSitesResult.rows[0]?.count ?? 0), 10) || 0) > 0;
    const shouldBePrimary = data.isPrimary === true || !hasExistingSites;
    if (shouldBePrimary) {
      await query('UPDATE sites SET is_primary = false WHERE account_id = $1', [accountId]);
    }
    const result = await query(
      `INSERT INTO sites (
        account_id, name, slug, status, is_primary,
        address_line1, address_line2, city, state, postal_code, country,
        timezone, emergency_address,
        created_at, updated_at
      ) VALUES (
        $1, $2, $3, COALESCE($4, 'active'), COALESCE($5, false),
        $6, $7, $8, $9, $10, $11,
        COALESCE($12, 'UTC'), COALESCE($13::jsonb, '{}'::jsonb),
        NOW(), NOW()
      )
      RETURNING *`,
      [
        accountId,
        name,
        slug,
        data.status || 'active',
        shouldBePrimary,
        data.addressLine1 || null,
        data.addressLine2 || null,
        data.city || null,
        data.state || null,
        data.postalCode || null,
        data.country || null,
        timezone,
        JSON.stringify(data.emergencyAddress || {}),
      ]
    );
    return mapRow(result.rows[0]);
  }

  static async update(id, patch = {}) {
    const current = await this.findById(id);
    const name = patch.name !== undefined ? String(patch.name || '').trim() || current.name : current.name;
    const timezone = patch.timezone !== undefined
      ? normalizeTimezone(patch.timezone, current.timezone || 'UTC')
      : current.timezone;
    const slug = patch.slug !== undefined
      ? await generateUniqueSlug(current.accountId, patch.slug || name, id)
      : current.slug;

    if (patch.isPrimary === true) {
      await query('UPDATE sites SET is_primary = false WHERE account_id = $1 AND id <> $2', [current.accountId, id]);
    }

    if (patch.isPrimary === false && current.isPrimary) {
      throw new BadRequestError('Select another primary site before unsetting this site.');
    }

    const result = await query(
      `UPDATE sites
       SET name = $1,
           slug = $2,
           status = COALESCE($3, status),
           is_primary = COALESCE($4, is_primary),
           address_line1 = $5,
           address_line2 = $6,
           city = $7,
           state = $8,
           postal_code = $9,
           country = $10,
           timezone = COALESCE($11, timezone),
           emergency_address = COALESCE($12::jsonb, emergency_address),
           updated_at = NOW()
       WHERE id = $13
       RETURNING *`,
      [
        name,
        slug,
        patch.status !== undefined ? patch.status : current.status,
        patch.isPrimary !== undefined ? patch.isPrimary : current.isPrimary,
        patch.addressLine1 !== undefined ? patch.addressLine1 : current.addressLine1 || null,
        patch.addressLine2 !== undefined ? patch.addressLine2 : current.addressLine2 || null,
        patch.city !== undefined ? patch.city : current.city || null,
        patch.state !== undefined ? patch.state : current.state || null,
        patch.postalCode !== undefined ? patch.postalCode : current.postalCode || null,
        patch.country !== undefined ? patch.country : current.country || null,
        timezone,
        patch.emergencyAddress !== undefined ? JSON.stringify(patch.emergencyAddress || {}) : JSON.stringify(current.emergencyAddress || {}),
        id,
      ]
    );
    return mapRow(result.rows[0]);
  }

  static async delete(id) {
    const current = await this.findById(id);

    const countResult = await query(
      `SELECT COUNT(*)::int AS count
       FROM sites
       WHERE account_id = $1`,
      [current.accountId]
    );
    const siteCount = Number.parseInt(String(countResult.rows[0]?.count ?? 0), 10) || 0;

    if (siteCount <= 1) {
      throw new BadRequestError('At least one site must remain on the account');
    }

    const main = await query(`SELECT number FROM asterisk.numbers WHERE site_id = $1 AND type = 'main'`, [id]);
    if (main.rows.length) {
      throw new BadRequestError(
        `${main.rows[0].number} is this site's Main number. Move it to another site on the Numbers page first.`
      );
    }

    if (current.isPrimary) {
      const fallbackResult = await query(
        `SELECT id
         FROM sites
         WHERE account_id = $1
           AND id <> $2
         ORDER BY is_primary DESC, created_at ASC
         LIMIT 1`,
        [current.accountId, id]
      );
      const fallbackSiteId = fallbackResult.rows[0]?.id || null;
      if (!fallbackSiteId) {
        throw new BadRequestError('Select another primary site before deleting this site');
      }
      await query(
        `UPDATE sites
         SET is_primary = true,
             updated_at = NOW()
         WHERE id = $1`,
        [fallbackSiteId]
      );
    }

    const result = await query(
      `DELETE FROM sites
       WHERE id = $1
       RETURNING *`,
      [id]
    );
    if (result.rows.length === 0) {
      throw new NotFoundError('Site');
    }
    return mapRow(result.rows[0]);
  }
}

