import { query } from '../../config/database.ts';
import { NotFoundError } from '../../utils/errors.ts';
import { isValidUuid } from '../../utils/uuid.ts';
import { Account } from './Account.js';
import { UserAccountMembership } from './UserAccountMembership.js';
import { UserPortalInvitation } from './UserPortalInvitation.js';

export const USER_ROLE_VALUES = ['super_admin', 'admin', 'account_owner', 'account_admin', 'user'];
const PLATFORM_ADMIN_ROLES = new Set(['super_admin', 'admin']);
const ACCOUNT_MANAGER_ROLES = new Set(['account_owner', 'account_admin']);

function isAccountActive(accountStatus) {
  return !accountStatus || accountStatus === 'active';
}

function effectiveCanUseApp(row) {
  return row.can_use_app !== false && isAccountActive(row.account_status);
}

function buildRelationshipSummary({
  accessibleAccounts = [],
  accountId = null,
  siteId = null,
  role = 'user',
  accountName = '',
  siteName = '',
}) {
  const defaultMembership =
    accessibleAccounts.find((membership) => membership.isDefault) || accessibleAccounts[0] || null;
  const activeMembership =
    accessibleAccounts.find((membership) => membership.accountId === accountId) || defaultMembership || null;

  return {
    accessibleAccounts,
    defaultMembership,
    defaultAccountId: defaultMembership?.accountId || null,
    defaultAccountName: defaultMembership?.accountName || '',
    defaultSiteId: defaultMembership?.siteId || null,
    defaultSiteName: defaultMembership?.siteName || '',
    defaultRole: defaultMembership?.role || role || 'user',
    activeMembership,
    activeAccountId: activeMembership?.accountId || accountId || null,
    activeAccountName: activeMembership?.accountName || accountName || '',
    activeSiteId: activeMembership?.siteId || siteId || null,
    activeSiteName: activeMembership?.siteName || siteName || '',
    activeRole: activeMembership?.role || role || 'user',
  };
}

export class User {
  /**
   * Fetch the minimal auth context needed for request authorization.
   * This is used by middleware to avoid pulling the full user profile on every request.
   */
  static async getAuthContext(userId) {
    // Guard against non-UUID inputs, which would otherwise raise a Postgres 22P02
    // invalid-uuid error.
    if (!isValidUuid(userId)) {
      return null;
    }

    const result = await query(
      `SELECT
         u.id,
         u.role,
         u.can_use_app,
         u.account_id,
         u.site_id,
         a.status AS account_status
       FROM users u
       LEFT JOIN accounts a ON a.id = u.account_id
       WHERE u.id = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      return null;
    }

    const row = result.rows[0];
    const memberships = await UserAccountMembership.listByUserId(userId);
    const relationship = buildRelationshipSummary({
      accessibleAccounts: memberships,
      accountId: row.account_id || null,
      siteId: row.site_id || null,
      role: row.role || 'user',
    });
    const role = PLATFORM_ADMIN_ROLES.has(row.role) ? row.role : (relationship.activeRole || 'user');
    return {
      id: row.id,
      role,
      accountId: row.account_id || null,
      siteId: row.site_id || null,
      accountStatus: row.account_status || null,
      accountActive: isAccountActive(row.account_status),
      isAdmin: PLATFORM_ADMIN_ROLES.has(role),
      isAccountManager: ACCOUNT_MANAGER_ROLES.has(role),
      canUseApp: effectiveCanUseApp(row),
      ...relationship,
    };
  }

  static async isSuperAdmin(userId) {
    const result = await query('SELECT role FROM users WHERE id = $1', [userId]);
    if (result.rows.length === 0) return false;
    return result.rows[0].role === 'super_admin';
  }
  static async findById(id) {
    const result = await query(
      `SELECT
        u.*,
        a.name AS account_name,
        a.phone AS account_phone,
        a.address_line1 AS account_address_line1,
        a.address_line2 AS account_address_line2,
        a.city AS account_city,
        a.state AS account_state,
        a.postal_code AS account_postal_code,
        a.country AS account_country,
        a.subscription_tier AS account_subscription_tier,
        a.status AS account_status,
        a.stripe_customer_id AS account_stripe_customer_id,
        a.stripe_subscription_id AS account_stripe_subscription_id,
        a.billing_settings AS account_billing_settings,
        a.tos_accepted_at AS account_tos_accepted_at,
        a.privacy_accepted_at AS account_privacy_accepted_at,
        a.tos_version AS account_tos_version,
        a.privacy_version AS account_privacy_version,
        s.name AS site_name,
        s.timezone AS site_timezone,
        a.provision_settings AS acct_provision_settings
       FROM users u
       LEFT JOIN accounts a ON a.id = u.account_id
       LEFT JOIN sites s ON s.id = u.site_id
       WHERE u.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      throw new NotFoundError('User');
    }

    const user = this.mapRowToUser(result.rows[0]);
    const accessibleAccounts = await UserAccountMembership.listByUserId(id);
    const relationship = buildRelationshipSummary({
      accessibleAccounts,
      accountId: user.accountId || null,
      siteId: user.siteId || null,
      role: user.role || 'user',
      accountName: user.accountName || '',
      siteName: user.siteName || '',
    });
    return {
      ...user,
      ...relationship,
    };
  }

  // Minimal raw lookup for self-hosted login: returns the credential/gating fields only
  // (including password_hash, which mapRowToUser intentionally never exposes).
  static async findAuthByEmail(email) {
    const result = await query(
      `SELECT u.id, u.email, u.password_hash, u.role, u.status, u.can_use_app,
              u.email_confirmed_at, u.first_name, u.last_name,
              a.status AS account_status
         FROM users u
         LEFT JOIN accounts a ON a.id = u.account_id
        WHERE lower(u.email) = lower($1)
        LIMIT 1`,
      [email]
    );
    return result.rows[0] || null;
  }

  // Set (or clear) a user's bcrypt password hash. Used by login-password changes, admin
  // user create/update, and the password-reset flow.
  static async setPasswordHash(userId, passwordHash) {
    await query(
      `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`,
      [userId, passwordHash]
    );
  }

  static async getPreferredUserIdByAccountId(accountId) {
    if (!accountId) return null;
    const result = await query(
      `SELECT m.user_id AS id
       FROM user_account_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.account_id = $1
       ORDER BY
         CASE m.role
           WHEN 'account_owner' THEN 0
           WHEN 'account_admin' THEN 1
           ELSE 2
         END,
         m.updated_at DESC,
         u.created_at ASC
       LIMIT 1`,
      [accountId]
    );
    return result.rows[0]?.id || null;
  }

  static async findAll() {
    const result = await query(
      `SELECT
        u.id,
        u.email,
        u.role,
        u.can_use_app,
        u.first_name,
        u.last_name,
        u.timezone,
        u.account_id,
        u.site_id,
        u.created_at,
        u.updated_at,
        a.status AS account_status,
        a.name AS company_name
      FROM users u
      LEFT JOIN accounts a ON a.id = u.account_id
      ORDER BY u.created_at DESC`
    );
    return Promise.all(result.rows.map(async (row) => {
      const accessibleAccounts = await UserAccountMembership.listByUserId(row.id);
      const relationship = buildRelationshipSummary({
        accessibleAccounts,
        accountId: row.account_id || null,
        siteId: row.site_id || null,
        role: row.role || 'user',
        accountName: row.company_name || '',
      });
      return {
        id: row.id,
        email: row.email,
        role: relationship.activeRole || row.role || 'user',
        canUseApp: effectiveCanUseApp(row),
        accountId: row.account_id || null,
        siteId: row.site_id || null,
        firstName: row.first_name || '',
        lastName: row.last_name || '',
        companyName: row.company_name || '',
        timezone: row.timezone || 'UTC',
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        ...relationship,
      };
    }));
  }

  static async listByAccountId(accountId) {
    const result = await query(
      `WITH primary_memberships AS (
         SELECT m.user_id, m.account_id, m.site_id, m.role
         FROM user_account_memberships m
         WHERE m.account_id = $1
           AND m.is_default = true
       )
       SELECT
        u.id,
        u.email,
        primary_memberships.role,
        u.status,
        u.can_use_app,
        u.first_name,
        u.last_name,
       u.timezone,
        primary_memberships.account_id,
        primary_memberships.site_id,
        u.created_at,
        u.updated_at,
        a.status AS account_status,
        s.name AS site_name,
        0 AS call_count,
        COALESCE(ext_agg.extensions, '[]'::jsonb) AS extensions,
        COALESCE(dev_agg.devices, '[]'::jsonb) AS devices
       FROM primary_memberships
       JOIN users u ON u.id = primary_memberships.user_id
       LEFT JOIN accounts a ON a.id = primary_memberships.account_id
       LEFT JOIN sites s ON s.id = primary_memberships.site_id
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object(
           'id', e.id,
           'extNumber', e.extension,
           'name', e.display_name
         ) ORDER BY e.extension) AS extensions
         FROM asterisk.extensions e
         JOIN asterisk.tenants t ON t.id = e.tenant_id
         WHERE e.assigned_user_id = u.id
           AND t.account_id = $1
       ) ext_agg ON TRUE
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(DISTINCT jsonb_build_object(
           'id', d.id,
           'mac', d.mac,
           'make', d.make,
           'model', d.model
         )) AS devices
         FROM asterisk.extensions e2
         JOIN asterisk.tenants t2 ON t2.id = e2.tenant_id
         JOIN device_extensions de ON de.account_id = t2.account_id AND de.ext_number = e2.extension
         JOIN asterisk.hardware_devices d ON d.id = de.device_id
         WHERE e2.assigned_user_id = u.id
           AND t2.account_id = $1
       ) dev_agg ON TRUE
       ORDER BY
         CASE primary_memberships.role
           WHEN 'account_owner' THEN 0
           WHEN 'account_admin' THEN 1
           ELSE 2
         END,
         COALESCE(u.first_name, u.email) ASC`,
      [accountId]
    );

    const invitations = await UserPortalInvitation.listByUserIds(result.rows.map((row) => row.id));

    return result.rows.map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role || 'user',
      status: row.status || 'active',
      canUseApp: effectiveCanUseApp(row),
      firstName: row.first_name || '',
      lastName: row.last_name || '',
      timezone: row.timezone || 'UTC',
      accountId: row.account_id || null,
      siteId: row.site_id || null,
      siteName: row.site_name || '',
      callCount: Number.parseInt(String(row.call_count ?? 0), 10) || 0,
      extensions: Array.isArray(row.extensions) ? row.extensions : [],
      devices: Array.isArray(row.devices) ? row.devices : [],
      portalInvitation: invitations.get(row.id) || null,
      portalInviteState: invitations.get(row.id)?.inviteState || 'not_invited',
      createdAt: row.created_at ? row.created_at.toISOString() : null,
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    }));
  }

  static async listAccessibleByAccountId(accountId) {
    const result = await query(
      `WITH memberships AS (
         SELECT m.user_id, m.account_id, m.site_id, m.role, m.is_default
         FROM user_account_memberships m
         WHERE m.account_id = $1
       )
       SELECT
        u.id,
        u.email,
        memberships.role,
        u.status,
        u.can_use_app,
        u.first_name,
        u.last_name,
       u.timezone,
        memberships.account_id,
        memberships.site_id,
        memberships.is_default,
        u.created_at,
        u.updated_at,
        a.status AS account_status,
        s.name AS site_name,
        0 AS call_count,
        COALESCE(ext_agg.extensions, '[]'::jsonb) AS extensions,
        COALESCE(dev_agg.devices, '[]'::jsonb) AS devices
       FROM memberships
       JOIN users u ON u.id = memberships.user_id
       LEFT JOIN accounts a ON a.id = memberships.account_id
       LEFT JOIN sites s ON s.id = memberships.site_id
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object(
           'id', e.id,
           'extNumber', e.extension,
           'name', e.display_name
         ) ORDER BY e.extension) AS extensions
         FROM asterisk.extensions e
         JOIN asterisk.tenants t ON t.id = e.tenant_id
         WHERE e.assigned_user_id = u.id
           AND t.account_id = $1
       ) ext_agg ON TRUE
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(DISTINCT jsonb_build_object(
           'id', d.id,
           'mac', d.mac,
           'make', d.make,
           'model', d.model
         )) AS devices
         FROM asterisk.extensions e2
         JOIN asterisk.tenants t2 ON t2.id = e2.tenant_id
         JOIN device_extensions de ON de.account_id = t2.account_id AND de.ext_number = e2.extension
         JOIN asterisk.hardware_devices d ON d.id = de.device_id
         WHERE e2.assigned_user_id = u.id
           AND t2.account_id = $1
       ) dev_agg ON TRUE
       ORDER BY
         CASE memberships.role
           WHEN 'account_owner' THEN 0
           WHEN 'account_admin' THEN 1
           ELSE 2
         END,
         COALESCE(u.first_name, u.email) ASC`,
      [accountId]
    );

    const invitations = await UserPortalInvitation.listByUserIds(result.rows.map((row) => row.id));

    return result.rows.map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role || 'user',
      status: row.status || 'active',
      canUseApp: effectiveCanUseApp(row),
      firstName: row.first_name || '',
      lastName: row.last_name || '',
      timezone: row.timezone || 'UTC',
      accountId: row.account_id || null,
      siteId: row.site_id || null,
      siteName: row.site_name || '',
      isDefault: row.is_default === true,
      callCount: Number.parseInt(String(row.call_count ?? 0), 10) || 0,
      extensions: Array.isArray(row.extensions) ? row.extensions : [],
      devices: Array.isArray(row.devices) ? row.devices : [],
      portalInvitation: invitations.get(row.id) || null,
      portalInviteState: invitations.get(row.id)?.inviteState || 'not_invited',
      createdAt: row.created_at ? row.created_at.toISOString() : null,
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    }));
  }

  static async isAdmin(userId) {
    const result = await query(
      'SELECT role FROM users WHERE id = $1',
      [userId]
    );
    
    if (result.rows.length === 0) {
      return false;
    }
    
    return PLATFORM_ADMIN_ROLES.has(result.rows[0].role);
  }

  static async update(id, updates) {
    const current = await this.findById(id);
    const nextAccountId = updates.accountId ?? updates.account_id ?? current.accountId ?? null;
    const userFields = [
      'email',
      'timezone',
      'first_name',
      'last_name',
      'role',
      'status',
      'can_use_app',
      'account_id',
      'site_id',
    ];

    const fields = [];
    const values = [];
    let paramIndex = 1;

    const camelToDb = {
      firstName: 'first_name',
      lastName: 'last_name',
      canUseApp: 'can_use_app',
    };

    Object.entries(updates).forEach(([key, value]) => {
      const dbKey = camelToDb[key] || key;

      if (userFields.includes(dbKey)) {
        fields.push(`${dbKey} = $${paramIndex}`);
        values.push(value);
        paramIndex++;
      }
    });

    let wroteExternalState = false;
    if (nextAccountId) {
      const accountPatch = {};
      if (updates.companyName !== undefined || updates.company_name !== undefined) {
        accountPatch.name = updates.companyName ?? updates.company_name;
      }
      if (updates.phone !== undefined) accountPatch.phone = updates.phone;
      if (updates.addressLine1 !== undefined || updates.address_line1 !== undefined) {
        accountPatch.addressLine1 = updates.addressLine1 ?? updates.address_line1;
      }
      if (updates.addressLine2 !== undefined || updates.address_line2 !== undefined) {
        accountPatch.addressLine2 = updates.addressLine2 ?? updates.address_line2;
      }
      if (updates.city !== undefined) accountPatch.city = updates.city;
      if (updates.state !== undefined) accountPatch.state = updates.state;
      if (updates.postalCode !== undefined || updates.postal_code !== undefined) {
        accountPatch.postalCode = updates.postalCode ?? updates.postal_code;
      }
      if (updates.country !== undefined) accountPatch.country = updates.country;
      if (updates.subscriptionTier !== undefined || updates.subscription_tier !== undefined) {
        accountPatch.subscriptionTier = updates.subscriptionTier ?? updates.subscription_tier;
      }
      if (updates.stripeCustomerId !== undefined || updates.stripe_customer_id !== undefined) {
        accountPatch.stripeCustomerId = updates.stripeCustomerId ?? updates.stripe_customer_id;
      }
      if (updates.stripeSubscriptionId !== undefined || updates.stripe_subscription_id !== undefined) {
        accountPatch.stripeSubscriptionId = updates.stripeSubscriptionId ?? updates.stripe_subscription_id;
      }
      if (updates.billingSettings !== undefined || updates.billing_settings !== undefined) {
        accountPatch.billingSettings = updates.billingSettings ?? updates.billing_settings;
      }
      if (updates.tosAcceptedAt !== undefined || updates.tos_accepted_at !== undefined) {
        accountPatch.tosAcceptedAt = updates.tosAcceptedAt ?? updates.tos_accepted_at;
      }
      if (updates.privacyAcceptedAt !== undefined || updates.privacy_accepted_at !== undefined) {
        accountPatch.privacyAcceptedAt = updates.privacyAcceptedAt ?? updates.privacy_accepted_at;
      }
      if (updates.tosVersion !== undefined || updates.tos_version !== undefined) {
        accountPatch.tosVersion = updates.tosVersion ?? updates.tos_version;
      }
      if (updates.privacyVersion !== undefined || updates.privacy_version !== undefined) {
        accountPatch.privacyVersion = updates.privacyVersion ?? updates.privacy_version;
      }
      if (Object.keys(accountPatch).length > 0) {
        await Account.update(nextAccountId, accountPatch);
        wroteExternalState = true;
      }
    }

    if (fields.length === 0) {
      if (wroteExternalState) {
        return this.findById(id);
      }
      throw new Error('No valid fields to update');
    }

    fields.push('updated_at = NOW()');
    values.push(id);

    const sql = `
      UPDATE users
      SET ${fields.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING *
    `;

    const result = await query(sql, values);

    if (result.rows.length === 0) {
      throw new NotFoundError('User');
    }

    return this.findById(id);
  }

  static mapRowToUser(row) {
    const rawBilling = row.account_billing_settings || {};
    const defaultBillingSettings = {
      basePlanMonthlyChargeUsd: null,
      basePlanIncludedAudioHours: null,
    };
    const sanitizeNonNegativeNumberOrNull = (v) => {
      if (v === null || v === undefined) return null;
      const n = typeof v === 'number' ? v : Number.parseFloat(String(v));
      if (!Number.isFinite(n) || n < 0) return null;
      return n;
    };
    const basePlanMonthlyChargeUsd = sanitizeNonNegativeNumberOrNull(
      rawBilling.base_plan_monthly_charge_usd ?? rawBilling.basePlanMonthlyChargeUsd ?? null
    );
    const basePlanIncludedAudioHours = sanitizeNonNegativeNumberOrNull(
      rawBilling.base_plan_included_audio_hours ?? rawBilling.basePlanIncludedAudioHours ?? null
    );
    const sanitizedBilling = {
      basePlanMonthlyChargeUsd,
      basePlanIncludedAudioHours,
    };

    const rawProvision = row.acct_provision_settings || {};
    const sanitizedProvision = {
      enabled: rawProvision.enabled !== false,
      sipHost: rawProvision.sip_host || '',
      defaultSipPort: Number(rawProvision.default_sip_port) || 5060,
      defaultTransport: [0, 1, 2].includes(rawProvision.default_transport) ? rawProvision.default_transport : 0,
      defaultLineKeys: Array.isArray(rawProvision.default_line_keys) ? rawProvision.default_line_keys : [true, false, false, false],
      defaultWebPassword: rawProvision.default_web_password || '',
      voicemailCode: rawProvision.voicemail_code || '*97',
      authUsername: rawProvision.auth_username || '',
      authPassword: rawProvision.auth_password || '',
      firmwareUrl: rawProvision.firmware_url || '',
    };

    return {
      id: row.id,
      email: row.email,
      role: row.role || 'user',
      isAdmin: PLATFORM_ADMIN_ROLES.has(row.role),
      isAccountManager: ACCOUNT_MANAGER_ROLES.has(row.role),
      canUseApp: effectiveCanUseApp(row),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      accountId: row.account_id || null,
      siteId: row.site_id || null,
      accountName: row.account_name || '',
      siteName: row.site_name || '',
      subscriptionTier: row.account_subscription_tier || 'free',
      stripeCustomerId: row.account_stripe_customer_id || '',
      stripeSubscriptionId: row.account_stripe_subscription_id || '',
      timezone: row.timezone || 'UTC',
      firstName: row.first_name || '',
      lastName: row.last_name || '',
      companyName: row.account_name || '',
      phone: row.account_phone || '',
      addressLine1: row.account_address_line1 || '',
      addressLine2: row.account_address_line2 || '',
      city: row.account_city || '',
      state: row.account_state || '',
      postalCode: row.account_postal_code || '',
      country: row.account_country || '',
      tosAcceptedAt: row.account_tos_accepted_at
        ? row.account_tos_accepted_at.toISOString()
        : null,
      privacyAcceptedAt: row.account_privacy_accepted_at
        ? row.account_privacy_accepted_at.toISOString()
        : null,
      tosVersion: row.account_tos_version || '',
      privacyVersion: row.account_privacy_version || '',
      billingSettings: {
        ...defaultBillingSettings,
        ...sanitizedBilling,
      },
      provisionSettings: sanitizedProvision,
    };
  }
}

