import { query } from '../../config/database.js';
import { NotFoundError } from '../../utils/errors.js';

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'account';
}

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status || 'active',
    billingEmail: row.billing_email || '',
    phone: row.phone || '',
    addressLine1: row.address_line1 || '',
    addressLine2: row.address_line2 || '',
    city: row.city || '',
    state: row.state || '',
    postalCode: row.postal_code || '',
    country: row.country || '',
    subscriptionTier: row.subscription_tier || 'free',
    pbxPlatform: row.pbx_platform || 'freepbx',
    stripeCustomerId: row.stripe_customer_id || null,
    stripeSubscriptionId: row.stripe_subscription_id || null,
    billingSettings: row.billing_settings || {},
    tosAcceptedAt: row.tos_accepted_at ? row.tos_accepted_at.toISOString() : null,
    privacyAcceptedAt: row.privacy_accepted_at ? row.privacy_accepted_at.toISOString() : null,
    tosVersion: row.tos_version || '',
    privacyVersion: row.privacy_version || '',
    createdAt: row.created_at ? row.created_at.toISOString() : null,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    owner: row.owner_id ? {
      id: row.owner_id,
      email: row.owner_email || '',
      firstName: row.owner_first_name || '',
      lastName: row.owner_last_name || '',
    } : null,
    primarySite: row.primary_site_id ? {
      id: row.primary_site_id,
      name: row.primary_site_name || '',
      timezone: row.primary_site_timezone || 'UTC',
    } : null,
    memberCount: Number.parseInt(String(row.member_count ?? 0), 10) || 0,
    siteCount: Number.parseInt(String(row.site_count ?? 0), 10) || 0,
    callCount: Number.parseInt(String(row.call_count ?? 0), 10) || 0,
    pbxEnabled: row.pbx_enabled === true,
    pbxHost: row.pbx_host || '',
  };
}

async function generateUniqueSlug(base, excludeId = null) {
  const root = slugify(base);
  let candidate = root;
  let counter = 1;

  for (;;) {
    const result = await query(
      `SELECT id
       FROM accounts
       WHERE slug = $1
         AND ($2::uuid IS NULL OR id <> $2::uuid)
       LIMIT 1`,
      [candidate, excludeId]
    );
    if (result.rows.length === 0) return candidate;
    counter += 1;
    candidate = `${root}-${counter}`;
  }
}

export class Account {
  static mapRow(row) {
    return mapRow(row);
  }

  static async findById(id) {
    const result = await query('SELECT * FROM accounts WHERE id = $1 LIMIT 1', [id]);
    if (result.rows.length === 0) {
      throw new NotFoundError('Account');
    }
    return mapRow(result.rows[0]);
  }

  static async listWithSummary(search = '') {
    const normalizedSearch = String(search || '').trim();
    const params = [];
    let whereClause = '';
    if (normalizedSearch) {
      params.push(`%${normalizedSearch}%`);
      whereClause = `
        WHERE (
          a.name ILIKE $1
          OR COALESCE(owner.email, '') ILIKE $1
          OR COALESCE(owner.first_name || ' ' || owner.last_name, '') ILIKE $1
        )
      `;
    }

    const result = await query(
      `SELECT
        a.*,
        owner.id AS owner_id,
        owner.email AS owner_email,
        owner.first_name AS owner_first_name,
        owner.last_name AS owner_last_name,
        primary_site.id AS primary_site_id,
        primary_site.name AS primary_site_name,
        primary_site.timezone AS primary_site_timezone,
        counts.member_count,
        counts.site_count,
        counts.call_count,
        COALESCE((a.freepbx_settings ->> 'enabled')::boolean, false) AS pbx_enabled,
        COALESCE(a.freepbx_settings ->> 'host', '') AS pbx_host
       FROM accounts a
       LEFT JOIN LATERAL (
         WITH explicit_memberships AS (
           SELECT m.user_id, m.role
           FROM user_account_memberships m
           WHERE m.account_id = a.id
         ),
         fallback_memberships AS (
           SELECT u.id AS user_id, u.role
           FROM users u
           WHERE u.account_id = a.id
             AND u.role IN ('account_owner', 'account_admin', 'user')
             AND NOT EXISTS (
               SELECT 1
               FROM explicit_memberships em
               WHERE em.user_id = u.id
             )
         ),
         memberships AS (
           SELECT * FROM explicit_memberships
           UNION ALL
           SELECT * FROM fallback_memberships
         )
         SELECT u.id, u.email, u.first_name, u.last_name
         FROM memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.role = 'account_owner'
         ORDER BY u.updated_at DESC, u.created_at ASC
         LIMIT 1
       ) owner ON TRUE
       LEFT JOIN LATERAL (
         SELECT s.id, s.name, s.timezone
         FROM sites s
         WHERE s.account_id = a.id
         ORDER BY s.is_primary DESC, s.created_at ASC
         LIMIT 1
       ) primary_site ON TRUE
       LEFT JOIN LATERAL (
         WITH explicit_memberships AS (
           SELECT m.user_id, m.account_id
           FROM user_account_memberships m
           WHERE m.account_id = a.id
         ),
         fallback_memberships AS (
           SELECT u.id AS user_id, u.account_id
           FROM users u
           WHERE u.account_id = a.id
             AND u.role IN ('account_owner', 'account_admin', 'user')
             AND NOT EXISTS (
               SELECT 1
               FROM explicit_memberships em
               WHERE em.user_id = u.id
             )
         ),
         memberships AS (
           SELECT * FROM explicit_memberships
           UNION ALL
           SELECT * FROM fallback_memberships
         )
         SELECT
          (SELECT COUNT(DISTINCT memberships.user_id)::int FROM memberships) AS member_count,
          (SELECT COUNT(*)::int FROM sites s WHERE s.account_id = a.id) AS site_count,
          (SELECT COUNT(*)::int FROM interactions c WHERE c.account_id = a.id) AS call_count
       ) counts ON TRUE
       ${whereClause}
       ORDER BY a.name ASC`,
      params
    );

    return result.rows.map(mapRow);
  }

  static async findAdminById(id) {
    const result = await query(
      `SELECT
        a.*,
        owner.id AS owner_id,
        owner.email AS owner_email,
        owner.first_name AS owner_first_name,
        owner.last_name AS owner_last_name,
        primary_site.id AS primary_site_id,
        primary_site.name AS primary_site_name,
        primary_site.timezone AS primary_site_timezone,
        counts.member_count,
        counts.site_count,
        counts.call_count,
        COALESCE((a.freepbx_settings ->> 'enabled')::boolean, false) AS pbx_enabled,
        COALESCE(a.freepbx_settings ->> 'host', '') AS pbx_host
       FROM accounts a
       LEFT JOIN LATERAL (
         WITH explicit_memberships AS (
           SELECT m.user_id, m.role
           FROM user_account_memberships m
           WHERE m.account_id = a.id
         ),
         fallback_memberships AS (
           SELECT u.id AS user_id, u.role
           FROM users u
           WHERE u.account_id = a.id
             AND u.role IN ('account_owner', 'account_admin', 'user')
             AND NOT EXISTS (
               SELECT 1
               FROM explicit_memberships em
               WHERE em.user_id = u.id
             )
         ),
         memberships AS (
           SELECT * FROM explicit_memberships
           UNION ALL
           SELECT * FROM fallback_memberships
         )
         SELECT u.id, u.email, u.first_name, u.last_name
         FROM memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.role = 'account_owner'
         ORDER BY u.updated_at DESC, u.created_at ASC
         LIMIT 1
       ) owner ON TRUE
       LEFT JOIN LATERAL (
         SELECT s.id, s.name, s.timezone
         FROM sites s
         WHERE s.account_id = a.id
         ORDER BY s.is_primary DESC, s.created_at ASC
         LIMIT 1
       ) primary_site ON TRUE
       LEFT JOIN LATERAL (
         WITH explicit_memberships AS (
           SELECT m.user_id, m.account_id
           FROM user_account_memberships m
           WHERE m.account_id = a.id
         ),
         fallback_memberships AS (
           SELECT u.id AS user_id, u.account_id
           FROM users u
           WHERE u.account_id = a.id
             AND u.role IN ('account_owner', 'account_admin', 'user')
             AND NOT EXISTS (
               SELECT 1
               FROM explicit_memberships em
               WHERE em.user_id = u.id
             )
         ),
         memberships AS (
           SELECT * FROM explicit_memberships
           UNION ALL
           SELECT * FROM fallback_memberships
         )
         SELECT
          (SELECT COUNT(DISTINCT memberships.user_id)::int FROM memberships) AS member_count,
          (SELECT COUNT(*)::int FROM sites s WHERE s.account_id = a.id) AS site_count,
          (SELECT COUNT(*)::int FROM interactions c WHERE c.account_id = a.id) AS call_count
       ) counts ON TRUE
       WHERE a.id = $1
       LIMIT 1`,
      [id]
    );
    if (result.rows.length === 0) {
      throw new NotFoundError('Account');
    }
    return mapRow(result.rows[0]);
  }

  static async create(data = {}) {
    const name = String(data.name || '').trim() || 'Account';
    const slug = await generateUniqueSlug(data.slug || name);
    const result = await query(
      `INSERT INTO accounts (
        name, slug, status, billing_email, phone,
        address_line1, address_line2, city, state, postal_code, country,
        subscription_tier, pbx_platform, stripe_customer_id, stripe_subscription_id, billing_settings,
        tos_accepted_at, privacy_accepted_at, tos_version, privacy_version,
        created_at, updated_at
      ) VALUES (
        $1, $2, COALESCE($3, 'active'), $4, $5,
        $6, $7, $8, $9, $10, $11,
        COALESCE($12, 'free'), COALESCE($13, 'freepbx'), $14, $15, COALESCE($16::jsonb, '{}'::jsonb),
        $17, $18, $19, $20,
        NOW(), NOW()
      )
      RETURNING *`,
      [
        name,
        slug,
        data.status || 'active',
        data.billingEmail || null,
        data.phone || null,
        data.addressLine1 || null,
        data.addressLine2 || null,
        data.city || null,
        data.state || null,
        data.postalCode || null,
        data.country || null,
        data.subscriptionTier || 'free',
        data.pbxPlatform === 'asterisk' ? 'asterisk' : 'freepbx',
        data.stripeCustomerId || null,
        data.stripeSubscriptionId || null,
        JSON.stringify(data.billingSettings || {}),
        data.tosAcceptedAt || null,
        data.privacyAcceptedAt || null,
        data.tosVersion || null,
        data.privacyVersion || null,
      ]
    );
    return mapRow(result.rows[0]);
  }

  static async update(id, patch = {}) {
    const current = await this.findById(id);
    const nextName = patch.name !== undefined ? String(patch.name || '').trim() || current.name : current.name;
    const nextSlug = patch.slug !== undefined
      ? await generateUniqueSlug(patch.slug || nextName, id)
      : current.slug;

    const result = await query(
      `UPDATE accounts
       SET name = $1,
           slug = $2,
           status = COALESCE($3, status),
           billing_email = $4,
           phone = $5,
           address_line1 = $6,
           address_line2 = $7,
           city = $8,
           state = $9,
           postal_code = $10,
           country = $11,
           subscription_tier = COALESCE($12, subscription_tier),
           stripe_customer_id = $13,
           stripe_subscription_id = $14,
           billing_settings = COALESCE($15::jsonb, billing_settings),
           tos_accepted_at = $16,
           privacy_accepted_at = $17,
           tos_version = $18,
           privacy_version = $19,
           pbx_platform = COALESCE($20, pbx_platform),
           updated_at = NOW()
       WHERE id = $21
       RETURNING *`,
      [
        nextName,
        nextSlug,
        patch.status !== undefined ? patch.status : current.status,
        patch.billingEmail !== undefined ? patch.billingEmail : current.billingEmail || null,
        patch.phone !== undefined ? patch.phone : current.phone || null,
        patch.addressLine1 !== undefined ? patch.addressLine1 : current.addressLine1 || null,
        patch.addressLine2 !== undefined ? patch.addressLine2 : current.addressLine2 || null,
        patch.city !== undefined ? patch.city : current.city || null,
        patch.state !== undefined ? patch.state : current.state || null,
        patch.postalCode !== undefined ? patch.postalCode : current.postalCode || null,
        patch.country !== undefined ? patch.country : current.country || null,
        patch.subscriptionTier !== undefined ? patch.subscriptionTier : current.subscriptionTier,
        patch.stripeCustomerId !== undefined ? patch.stripeCustomerId : current.stripeCustomerId,
        patch.stripeSubscriptionId !== undefined ? patch.stripeSubscriptionId : current.stripeSubscriptionId,
        patch.billingSettings !== undefined ? JSON.stringify(patch.billingSettings || {}) : JSON.stringify(current.billingSettings || {}),
        patch.tosAcceptedAt !== undefined ? patch.tosAcceptedAt : current.tosAcceptedAt,
        patch.privacyAcceptedAt !== undefined ? patch.privacyAcceptedAt : current.privacyAcceptedAt,
        patch.tosVersion !== undefined ? patch.tosVersion : current.tosVersion || null,
        patch.privacyVersion !== undefined ? patch.privacyVersion : current.privacyVersion || null,
        patch.pbxPlatform === 'freepbx' || patch.pbxPlatform === 'asterisk' ? patch.pbxPlatform : null,
        id,
      ]
    );
    return mapRow(result.rows[0]);
  }
}

