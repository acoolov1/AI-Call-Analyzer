import { query } from '../../config/database.ts';
import { NotFoundError } from '../../utils/errors.ts';
import { isValidUuid } from '../../utils/uuid.ts';
import { UserAccountMembership } from './UserAccountMembership.js';
import { UserPortalInvitation } from './UserPortalInvitation.js';

const IDENTITY_FIELDS = {
  email: 'email',
  timezone: 'timezone',
  firstName: 'first_name',
  lastName: 'last_name',
  status: 'status',
};

function toIso(value) {
  return value ? value.toISOString() : null;
}

function nonNegativeNumberOrNull(value) {
  if (value === null || value === undefined) return null;
  const number = typeof value === 'number' ? value : Number.parseFloat(String(value));
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function mapBillingSettings(raw = {}) {
  return {
    basePlanMonthlyChargeUsd: nonNegativeNumberOrNull(
      raw.base_plan_monthly_charge_usd ?? raw.basePlanMonthlyChargeUsd ?? null
    ),
    basePlanIncludedAudioHours: nonNegativeNumberOrNull(
      raw.base_plan_included_audio_hours ?? raw.basePlanIncludedAudioHours ?? null
    ),
  };
}

function mapProvisionSettings(raw = {}) {
  return {
    enabled: raw.enabled !== false,
    sipHost: raw.sip_host || '',
    defaultSipPort: Number(raw.default_sip_port) || 5060,
    defaultTransport: [0, 1, 2].includes(raw.default_transport) ? raw.default_transport : 0,
    defaultLineKeys: Array.isArray(raw.default_line_keys) ? raw.default_line_keys : [true, false, false, false],
    defaultWebPassword: raw.default_web_password || '',
    voicemailCode: raw.voicemail_code || '*97',
    authUsername: raw.auth_username || '',
    authPassword: raw.auth_password || '',
    firmwareUrl: raw.firmware_url || '',
  };
}

function mapIdentity(row) {
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name || '',
    lastName: row.last_name || '',
    timezone: row.timezone || 'UTC',
    status: row.status || 'active',
    platformRole: row.platform_role || null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export class User {
  /** Who a session token belongs to, or null if the user no longer exists. */
  static async findIdentity(userId) {
    if (!isValidUuid(userId)) return null;
    const result = await query(
      'SELECT id, email, platform_role, status FROM users WHERE id = $1',
      [userId]
    );
    const row = result.rows[0];
    return row
      ? { id: row.id, email: row.email, platformRole: row.platform_role || null, status: row.status || 'active' }
      : null;
  }

  /** Credential lookup for login; the only query that returns password_hash. */
  static async findAuthByEmail(email) {
    const result = await query(
      `SELECT id, email, password_hash, platform_role, status, email_confirmed_at, first_name, last_name
       FROM users
       WHERE lower(email) = lower($1)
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

  /** The member whose profile the console shows for an account: the owner, else an admin. */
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

  /**
   * A person plus the account they are working in: `accountId` when given (the request's
   * account), otherwise their default.
   */
  static async findById(id, { accountId = null } = {}) {
    const result = await query('SELECT * FROM users WHERE id = $1', [id]);
    if (result.rows.length === 0) {
      throw new NotFoundError('User');
    }
    const identity = mapIdentity(result.rows[0]);
    const memberships = identity.platformRole ? [] : await UserAccountMembership.listByUserId(id);
    const membership = UserAccountMembership.pickActive(memberships, accountId);

    const accountResult = membership
      ? await query('SELECT * FROM accounts WHERE id = $1', [membership.accountId])
      : null;
    const account = accountResult?.rows[0] || null;

    return {
      ...identity,
      role: identity.platformRole || membership?.role || 'user',
      isAdmin: Boolean(identity.platformRole),
      canUseApp: Boolean(identity.platformRole) || UserAccountMembership.isUsable(membership),
      memberships,
      membership,
      accountId: membership?.accountId || null,
      accountName: membership?.accountName || '',
      siteId: membership?.siteId || null,
      siteName: membership?.siteName || '',
      subscriptionTier: account?.subscription_tier || 'free',
      stripeCustomerId: account?.stripe_customer_id || '',
      stripeSubscriptionId: account?.stripe_subscription_id || '',
      tosAcceptedAt: toIso(account?.tos_accepted_at),
      privacyAcceptedAt: toIso(account?.privacy_accepted_at),
      tosVersion: account?.tos_version || '',
      privacyVersion: account?.privacy_version || '',
      billingSettings: mapBillingSettings(account?.billing_settings || {}),
      provisionSettings: mapProvisionSettings(account?.provision_settings || {}),
    };
  }

  /** Console users list: everyone, with the accounts they belong to. */
  /** Customer users (everyone without a platform role), with the accounts they belong to. */
  static async listCustomers() {
    const users = await query('SELECT * FROM users WHERE platform_role IS NULL ORDER BY created_at DESC');
    const memberships = await Promise.all(users.rows.map((row) => UserAccountMembership.listByUserId(row.id)));
    return users.rows.map((row, index) => ({ ...mapIdentity(row), memberships: memberships[index] }));
  }

  /** Platform staff (super_admin / admin). */
  static async listStaff() {
    const users = await query('SELECT * FROM users WHERE platform_role IS NOT NULL ORDER BY created_at DESC');
    return users.rows.map((row) => ({ ...mapIdentity(row), memberships: [] }));
  }

  /** Everyone in an account, with this account's role, site, status and app access. */
  static async listByAccountId(accountId, { userId = null } = {}) {
    const result = await query(
      `SELECT
         u.id,
         u.email,
         u.first_name,
         u.last_name,
         u.timezone,
         u.created_at,
         u.updated_at,
         m.account_id,
         m.role,
         m.status,
         m.can_use_app,
         m.is_default,
         m.site_id,
         s.name AS site_name,
         (u.password_hash IS NOT NULL) AS has_password,
         EXISTS (
           SELECT 1 FROM user_account_memberships other
           WHERE other.user_id = u.id AND other.account_id <> m.account_id
         ) AS belongs_to_other_accounts,
         COALESCE(ext_agg.extensions, '[]'::jsonb) AS extensions,
         COALESCE(dev_agg.devices, '[]'::jsonb) AS devices
       FROM user_account_memberships m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN sites s ON s.id = m.site_id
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
       WHERE m.account_id = $1
         AND ($2::uuid IS NULL OR m.user_id = $2::uuid)
       ORDER BY
         CASE m.role
           WHEN 'account_owner' THEN 0
           WHEN 'account_admin' THEN 1
           ELSE 2
         END,
         COALESCE(u.first_name, u.email) ASC`,
      [accountId, userId]
    );

    const invitations = await UserPortalInvitation.listByUserIds(result.rows.map((row) => row.id));

    return result.rows.map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role,
      status: row.status,
      canUseApp: row.can_use_app === true,
      isDefault: row.is_default === true,
      firstName: row.first_name || '',
      lastName: row.last_name || '',
      timezone: row.timezone || 'UTC',
      accountId: row.account_id,
      siteId: row.site_id || null,
      siteName: row.site_name || '',
      extensions: Array.isArray(row.extensions) ? row.extensions : [],
      devices: Array.isArray(row.devices) ? row.devices : [],
      belongsToOtherAccounts: row.belongs_to_other_accounts === true,
      portalInvitation: invitations.get(row.id) || null,
      // Someone who already has a password has a login, however they got it.
      portalInviteState: row.has_password ? 'accepted' : invitations.get(row.id)?.inviteState || 'not_invited',
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    }));
  }

  static async findMember(accountId, userId) {
    const [member] = await this.listByAccountId(accountId, { userId });
    if (!member) {
      throw new NotFoundError('Account member');
    }
    return member;
  }

  /** Update identity fields (name, email, timezone, person-wide status). */
  static async update(id, updates) {
    const fields = [];
    const values = [];
    for (const [key, column] of Object.entries(IDENTITY_FIELDS)) {
      if (updates[key] !== undefined) {
        values.push(updates[key]);
        fields.push(`${column} = $${values.length}`);
      }
    }
    if (fields.length === 0) {
      throw new Error('No valid fields to update');
    }

    values.push(id);
    const result = await query(
      `UPDATE users SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${values.length} RETURNING id`,
      values
    );
    if (result.rows.length === 0) {
      throw new NotFoundError('User');
    }
  }
}
