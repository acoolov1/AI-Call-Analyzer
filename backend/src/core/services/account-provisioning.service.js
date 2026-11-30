import { randomUUID } from 'node:crypto';
import { getPool } from '../../config/database.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';
import { UserPortalInvitation } from '../models/UserPortalInvitation.js';
import { EmailIntegrationService } from './email-integration.service.js';
import { hashPassword, createPasswordResetToken } from './auth.service.js';
import { config } from '../../config/env.js';

const TENANT_MEMBER_ROLES = new Set(['account_owner', 'account_admin', 'user']);
const ASSIGNABLE_MEMBER_ROLES = new Set(['account_owner', 'account_admin', 'user']);
const PLACEHOLDER_EMAIL_DOMAIN = 'portal-disabled.wisecall.invalid';

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function buildPlaceholderEmail(seed = randomUUID()) {
  const safeSeed = String(seed || randomUUID()).trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  return `member-${safeSeed}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

function isPlaceholderEmail(value) {
  const email = normalizeEmail(value);
  return Boolean(email) && email.endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`);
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

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildFrontendUrl(path) {
  const baseUrl = config.cors.frontendUrl || 'http://localhost:3001';
  return new URL(path, baseUrl).toString();
}

function buildPortalInviteEmail({ firstName, accountName, actionLink }) {
  const safeName = escapeHtml(firstName || 'there');
  const safeAccountName = escapeHtml(accountName || 'your account');
  const safeLink = escapeHtml(actionLink);

  return `
    <p>Hi ${safeName},</p>
    <p>You have been invited to access ${safeAccountName} in WiseCall.</p>
    <p>
      <a href="${safeLink}" style="display:inline-block;padding:12px 18px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
        Set your password
      </a>
    </p>
    <p>If the button does not work, copy and paste this link into your browser:</p>
    <p><a href="${safeLink}">${safeLink}</a></p>
  `;
}

function slugify(value, fallback) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || fallback;
}

async function generateUniqueAccountSlug(client, base, excludeId = null) {
  const root = slugify(base, 'account');
  let candidate = root;
  let counter = 1;

  for (;;) {
    const result = await client.query(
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

async function generateUniqueSiteSlug(client, accountId, base, excludeId = null) {
  const root = slugify(base, 'site');
  let candidate = root;
  let counter = 1;

  for (;;) {
    const result = await client.query(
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

function resolveTenantAccess(role, requestedAccess = {}) {
  if (!TENANT_MEMBER_ROLES.has(role)) {
    throw new BadRequestError('Invalid tenant role');
  }

  return {
    canUseApp: typeof requestedAccess.canUseApp === 'boolean' ? requestedAccess.canUseApp : true,
  };
}

async function getAccountContext(client, accountId) {
  const result = await client.query(
    `SELECT a.id, a.name, primary_site.id AS primary_site_id, primary_site.timezone AS primary_site_timezone
     FROM accounts a
     LEFT JOIN LATERAL (
       SELECT s.id, s.timezone
       FROM sites s
       WHERE s.account_id = a.id
       ORDER BY s.is_primary DESC, s.created_at ASC
       LIMIT 1
     ) primary_site ON TRUE
     WHERE a.id = $1
     LIMIT 1`,
    [accountId]
  );
  if (result.rows.length === 0) {
    throw new NotFoundError('Account');
  }
  return result.rows[0];
}

async function assertSiteInAccount(client, accountId, siteId) {
  if (!siteId) return null;
  const result = await client.query(
    `SELECT id, timezone
     FROM sites
     WHERE id = $1
       AND account_id = $2
     LIMIT 1`,
    [siteId, accountId]
  );
  if (result.rows.length === 0) {
    throw new BadRequestError('Selected site does not belong to this account');
  }
  return result.rows[0];
}

async function getOwnerMemberCount(client, accountId) {
  const result = await client.query(
    `WITH explicit_memberships AS (
       SELECT m.user_id
       FROM user_account_memberships m
       WHERE m.account_id = $1
         AND m.role = 'account_owner'
     ),
     fallback_memberships AS (
       SELECT u.id AS user_id
       FROM users u
       WHERE u.account_id = $1
         AND u.role = 'account_owner'
         AND NOT EXISTS (
           SELECT 1
           FROM user_account_memberships m
           WHERE m.user_id = u.id
         )
     ),
     owners AS (
       SELECT user_id FROM explicit_memberships
       UNION
       SELECT user_id FROM fallback_memberships
     )
     SELECT COUNT(*)::int AS count
     FROM owners`,
    [accountId]
  );
  return result.rows[0]?.count || 0;
}

async function upsertUserRow(client, payload) {
  const result = await client.query(
    `INSERT INTO users (
      id,
      email,
      role,
      first_name,
      last_name,
      account_id,
      site_id,
      can_use_app,
      password_hash,
      timezone,
      created_at,
      updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      email = EXCLUDED.email,
      role = EXCLUDED.role,
      first_name = EXCLUDED.first_name,
      last_name = EXCLUDED.last_name,
      account_id = EXCLUDED.account_id,
      site_id = EXCLUDED.site_id,
      can_use_app = EXCLUDED.can_use_app,
      password_hash = COALESCE(EXCLUDED.password_hash, users.password_hash),
      timezone = EXCLUDED.timezone,
      updated_at = NOW()
    RETURNING id`,
    [
      payload.id,
      payload.email,
      payload.role,
      payload.firstName || null,
      payload.lastName || null,
      payload.accountId || null,
      payload.siteId || null,
      payload.canUseApp !== false,
      payload.passwordHash || null,
      payload.timezone || 'UTC',
    ]
  );
  return result.rows[0]?.id || null;
}

async function upsertMembershipRow(client, payload) {
  const result = await client.query(
    `INSERT INTO user_account_memberships (
      user_id,
      account_id,
      site_id,
      role,
      is_default,
      created_at,
      updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, NOW(), NOW()
    )
    ON CONFLICT (user_id, account_id) DO UPDATE SET
      site_id = EXCLUDED.site_id,
      role = EXCLUDED.role,
      is_default = EXCLUDED.is_default,
      updated_at = NOW()
    RETURNING user_id`,
    [
      payload.userId,
      payload.accountId,
      payload.siteId || null,
      payload.role,
      payload.isDefault === true,
    ]
  );

  if (payload.isDefault === true) {
    await client.query(
      `UPDATE user_account_memberships
       SET is_default = CASE WHEN account_id = $2 THEN true ELSE false END,
           updated_at = NOW()
       WHERE user_id = $1`,
      [payload.userId, payload.accountId]
    );
  }

  return result.rows[0]?.user_id || null;
}

async function provisionAccountShell(client, payload) {
  const accountName = String(payload.account?.name || '').trim();
  const siteName = String(payload.site?.name || '').trim() || 'Main';
  const siteTimezone = normalizeTimezone(payload.site?.timezone, 'UTC');

  if (!accountName) throw new BadRequestError('Account name is required');

  const accountSlug = await generateUniqueAccountSlug(client, payload.account?.slug || accountName);
  const accountResult = await client.query(
    `INSERT INTO accounts (
      name,
      slug,
      status,
      billing_email,
      phone,
      address_line1,
      address_line2,
      city,
      state,
      postal_code,
      country,
      subscription_tier,
      pbx_platform,
      billing_settings,
      tos_accepted_at,
      privacy_accepted_at,
      tos_version,
      privacy_version,
      created_at,
      updated_at
    ) VALUES (
      $1, $2, COALESCE($3, 'active'), $4, $5, $6, $7, $8, $9, $10, $11,
      COALESCE($12, 'free'), COALESCE($13, 'freepbx'), COALESCE($14::jsonb, '{}'::jsonb), $15, $16, $17, $18, NOW(), NOW()
    )
    RETURNING id`,
    [
      accountName,
      accountSlug,
      payload.account?.status || 'active',
      payload.account?.billingEmail || null,
      payload.account?.phone || null,
      payload.account?.addressLine1 || null,
      payload.account?.addressLine2 || null,
      payload.account?.city || null,
      payload.account?.state || null,
      payload.account?.postalCode || null,
      payload.account?.country || null,
      payload.account?.subscriptionTier || 'free',
      payload.account?.pbxPlatform === 'asterisk' ? 'asterisk' : 'freepbx',
      JSON.stringify(payload.account?.billingSettings || {}),
      payload.account?.tosAcceptedAt || null,
      payload.account?.privacyAcceptedAt || null,
      payload.account?.tosVersion || null,
      payload.account?.privacyVersion || null,
    ]
  );
  const accountId = accountResult.rows[0].id;

  const siteSlug = await generateUniqueSiteSlug(client, accountId, payload.site?.slug || siteName);
  const siteResult = await client.query(
    `INSERT INTO sites (
      account_id,
      name,
      slug,
      status,
      is_primary,
      address_line1,
      address_line2,
      city,
      state,
      postal_code,
      country,
      timezone,
      emergency_address,
      caller_id_name,
      caller_id_number,
      created_at,
      updated_at
    ) VALUES (
      $1, $2, $3, COALESCE($4, 'active'), true, $5, $6, $7, $8, $9, $10,
      COALESCE($11, 'UTC'), COALESCE($12::jsonb, '{}'::jsonb), $13, $14, NOW(), NOW()
    )
    RETURNING id, timezone`,
    [
      accountId,
      siteName,
      siteSlug,
      payload.site?.status || 'active',
      payload.site?.addressLine1 ?? payload.account?.addressLine1 ?? null,
      payload.site?.addressLine2 ?? payload.account?.addressLine2 ?? null,
      payload.site?.city ?? payload.account?.city ?? null,
      payload.site?.state ?? payload.account?.state ?? null,
      payload.site?.postalCode ?? payload.account?.postalCode ?? null,
      payload.site?.country ?? payload.account?.country ?? null,
      siteTimezone,
      JSON.stringify(payload.site?.emergencyAddress || {}),
      payload.site?.callerIdName || null,
      payload.site?.callerIdNumber || null,
    ]
  );
  const siteId = siteResult.rows[0].id;

  return {
    accountId,
    siteId,
    siteTimezone: siteResult.rows[0].timezone || 'UTC',
    accountName,
  };
}

async function provisionAccountWithOwner(client, payload) {
  const ownerEmail = normalizeEmail(payload.owner?.email);
  const ownerFirstName = String(payload.owner?.firstName || '').trim();
  const ownerLastName = String(payload.owner?.lastName || '').trim();
  const ownerId = String(payload.owner?.id || '').trim();

  if (!ownerEmail) throw new BadRequestError('Owner email is required');
  if (!ownerId) throw new BadRequestError('Owner id is required');

  const shell = await provisionAccountShell(client, payload);

  await upsertUserRow(client, {
    id: ownerId,
    email: ownerEmail,
    role: 'account_owner',
    firstName: ownerFirstName,
    lastName: ownerLastName,
    companyName: shell.accountName,
    accountId: shell.accountId,
    siteId: shell.siteId,
    canUseApp: true,
    passwordHash: payload.owner?.passwordHash || null,
    timezone: shell.siteTimezone || 'UTC',
  });
  await upsertMembershipRow(client, {
    userId: ownerId,
    accountId: shell.accountId,
    siteId: shell.siteId,
    role: 'account_owner',
    isDefault: true,
  });

  return {
    accountId: shell.accountId,
    siteId: shell.siteId,
    ownerId,
  };
}

async function buildInviteActionLink(userId) {
  // Self-hosted: mint a single-use password-reset token and point at our own reset page,
  // where the user sets their initial password (replaces Supabase recovery links).
  const rawToken = await createPasswordResetToken(userId);
  return buildFrontendUrl(`/reset-password?token=${encodeURIComponent(rawToken)}`);
}

async function sendPortalInvite({ userId, email, firstName, accountId, accountName, createdByUserId }) {
  const actionLink = await buildInviteActionLink(userId);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (7 * 24 * 60 * 60 * 1000));

  await EmailIntegrationService.sendEmail({
    to: email,
    subject: `Set up your WiseCall access for ${accountName}`,
    htmlBody: buildPortalInviteEmail({
      firstName,
      accountName,
      actionLink,
    }),
  });

  return UserPortalInvitation.upsert({
    userId,
    accountId,
    email,
    createdByUserId,
    lastSentAt: now,
    expiresAt,
    incrementSendCount: true,
  });
}

export class AccountProvisioningService {
  static async createManualAccount(payload = {}) {
    const accountName = String(payload.account?.name || '').trim();
    const siteName = String(payload.site?.name || '').trim() || 'Main';

    if (!accountName) throw new BadRequestError('Account name is required');

    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { accountId, siteId } = await provisionAccountShell(client, {
        account: {
          ...payload.account,
          name: accountName,
        },
        site: {
          ...payload.site,
          name: siteName,
        },
      });
      await client.query('COMMIT');
      return { accountId, siteId };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async createAccountWithOwner(payload = {}) {
    const accountName = String(payload.account?.name || '').trim();
    const ownerEmail = normalizeEmail(payload.owner?.email);
    const ownerPassword = String(payload.owner?.password || '');

    if (!accountName) throw new BadRequestError('Account name is required');
    if (!ownerEmail) throw new BadRequestError('Owner email is required');
    if (ownerPassword.length < 8) throw new BadRequestError('Owner password must be at least 8 characters');

    const ownerFirstName = String(payload.owner?.firstName || '').trim();
    const ownerLastName = String(payload.owner?.lastName || '').trim();
    const siteName = String(payload.site?.name || '').trim() || 'Main';

    const ownerId = randomUUID();
    const passwordHash = await hashPassword(ownerPassword);

    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { accountId, siteId } = await provisionAccountWithOwner(client, {
        account: {
          ...payload.account,
          name: accountName,
        },
        site: {
          ...payload.site,
          name: siteName,
        },
        owner: {
          id: ownerId,
          email: ownerEmail,
          firstName: ownerFirstName,
          lastName: ownerLastName,
          passwordHash,
        },
      });

      await client.query('COMMIT');

      return { accountId, siteId, ownerId };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async createSelfServiceAccountWithOwner(payload = {}) {
    const authUserId = String(payload.owner?.id || '').trim();
    const accountName = String(payload.account?.name || '').trim();
    const ownerEmail = normalizeEmail(payload.owner?.email);
    const ownerFirstName = String(payload.owner?.firstName || '').trim();
    const ownerLastName = String(payload.owner?.lastName || '').trim();
    const siteName = String(payload.site?.name || '').trim() || 'Main';

    if (!authUserId) throw new BadRequestError('Owner id is required');
    if (!accountName) throw new BadRequestError('Account name is required');
    if (!ownerEmail) throw new BadRequestError('Owner email is required');

    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const { accountId, siteId } = await provisionAccountWithOwner(client, {
        account: {
          ...payload.account,
          name: accountName,
        },
        site: {
          ...payload.site,
          name: siteName,
        },
        owner: {
          id: authUserId,
          email: ownerEmail,
          firstName: ownerFirstName,
          lastName: ownerLastName,
          passwordHash: payload.owner?.passwordHash || null,
        },
      });

      await client.query('COMMIT');

      return {
        accountId,
        siteId,
        ownerId: authUserId,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async createMember(payload = {}) {
    const accountId = String(payload.accountId || '').trim();
    const email = normalizeEmail(payload.email);
    const role = String(payload.role || 'user').trim();
    if (!ASSIGNABLE_MEMBER_ROLES.has(role)) {
      throw new BadRequestError('Invalid tenant role');
    }

    const firstName = String(payload.firstName || '').trim();
    const lastName = String(payload.lastName || '').trim();
    const access = resolveTenantAccess(role, payload);

    if (!accountId) throw new BadRequestError('accountId is required');
    if (access.canUseApp && !email) {
      throw new BadRequestError('Email is required when App access is enabled');
    }

    const authEmail = email || buildPlaceholderEmail();
    // Self-hosted: generate the id locally. No initial password - members with app access set
    // theirs via the emailed reset link (sendPortalInvite); members without app access never log in.
    const userId = randomUUID();

    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const account = await getAccountContext(client, accountId);
      const existingOwnerCount = await getOwnerMemberCount(client, accountId);
      if (role === 'account_owner' && existingOwnerCount > 0) {
        throw new BadRequestError('This account already has an owner. Use transfer ownership instead.');
      }
      const selectedSite = await assertSiteInAccount(client, accountId, payload.siteId || null);
      const siteId = selectedSite?.id || account.primary_site_id;
      const timezone = normalizeTimezone(
        payload.timezone,
        selectedSite?.timezone || account.primary_site_timezone || 'UTC'
      );

      if (!siteId) {
        throw new BadRequestError('This account does not have a site yet');
      }

      await upsertUserRow(client, {
        id: userId,
        email: authEmail,
        role,
        firstName,
        lastName,
        companyName: account.name,
        accountId,
        siteId,
        canUseApp: access.canUseApp,
        timezone,
      });
      await upsertMembershipRow(client, {
        userId,
        accountId,
        siteId,
        role,
        isDefault: true,
      });

      await client.query('COMMIT');
      let invitation = null;
      if (access.canUseApp) {
        invitation = await sendPortalInvite({
          userId,
          email: authEmail,
          firstName,
          accountId,
          accountName: account.name,
          createdByUserId: payload.createdByUserId || null,
        });
      } else {
        await UserPortalInvitation.deleteByUserId(userId);
      }
      return { userId, invitation };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async transferOwnership(payload = {}) {
    const accountId = String(payload.accountId || '').trim();
    const newOwnerUserId = String(payload.newOwnerUserId || '').trim();

    if (!accountId) throw new BadRequestError('accountId is required');
    if (!newOwnerUserId) throw new BadRequestError('newOwnerUserId is required');

    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const currentOwnerResult = await client.query(
        `WITH explicit_memberships AS (
           SELECT m.user_id AS id, m.site_id, m.role
           FROM user_account_memberships m
           WHERE m.account_id = $1
         ),
         fallback_memberships AS (
           SELECT u.id, u.site_id, u.role
           FROM users u
           WHERE u.account_id = $1
             AND u.role IN ('account_owner', 'account_admin', 'user')
             AND NOT EXISTS (
               SELECT 1
               FROM explicit_memberships em
               WHERE em.id = u.id
             )
         ),
         memberships AS (
           SELECT * FROM explicit_memberships
           UNION ALL
           SELECT * FROM fallback_memberships
         )
         SELECT id, site_id
         FROM memberships
         WHERE role = 'account_owner'
         LIMIT 1`,
        [accountId]
      );

      if (currentOwnerResult.rows.length === 0) {
        throw new BadRequestError('This account does not have a current owner');
      }

      const newOwnerResult = await client.query(
        `WITH explicit_memberships AS (
           SELECT m.user_id AS id, m.site_id, m.role
           FROM user_account_memberships m
           WHERE m.account_id = $2
         ),
         fallback_memberships AS (
           SELECT u.id, u.site_id, u.role
           FROM users u
           WHERE u.account_id = $2
             AND u.role IN ('account_owner', 'account_admin', 'user')
             AND NOT EXISTS (
               SELECT 1
               FROM explicit_memberships em
               WHERE em.id = u.id
             )
         ),
         memberships AS (
           SELECT * FROM explicit_memberships
           UNION ALL
           SELECT * FROM fallback_memberships
         )
         SELECT id, role, site_id
         FROM memberships
         WHERE id = $1
         LIMIT 1`,
        [newOwnerUserId, accountId]
      );

      if (newOwnerResult.rows.length === 0) {
        throw new BadRequestError('New owner must already be a member of this account');
      }

      const newOwner = newOwnerResult.rows[0];
      if (!TENANT_MEMBER_ROLES.has(newOwner.role)) {
        throw new BadRequestError('New owner must be an account member');
      }

      const currentOwnerId = currentOwnerResult.rows[0].id;
      const currentOwnerSiteId = currentOwnerResult.rows[0].site_id || null;
      const newOwnerSiteId = newOwner.site_id || null;
      if (currentOwnerId === newOwnerUserId) {
        await client.query('COMMIT');
        return { currentOwnerId, newOwnerId: newOwnerUserId };
      }

      await upsertMembershipRow(client, {
        userId: newOwnerUserId,
        accountId,
        siteId: newOwnerSiteId,
        role: 'account_owner',
        isDefault: false,
      });
      await upsertMembershipRow(client, {
        userId: currentOwnerId,
        accountId,
        siteId: currentOwnerSiteId,
        role: 'account_admin',
        isDefault: false,
      });

      await client.query(
        `UPDATE users
         SET role = CASE
           WHEN id = $2 THEN 'account_owner'
           WHEN id = $3 THEN 'account_admin'
           ELSE role
         END,
         updated_at = NOW()
         WHERE account_id = $1
           AND id IN ($2, $3)`,
        [accountId, newOwnerUserId, currentOwnerId]
      );

      await client.query('COMMIT');
      return { currentOwnerId, newOwnerId: newOwnerUserId };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async sendMemberPortalInvite(payload = {}) {
    const accountId = String(payload.accountId || '').trim();
    const userId = String(payload.userId || '').trim();
    if (!accountId) throw new BadRequestError('accountId is required');
    if (!userId) throw new BadRequestError('userId is required');

    const pool = getPool();
    const client = await pool.connect();
    try {
      const account = await getAccountContext(client, accountId);
      const memberResult = await client.query(
        `WITH explicit_memberships AS (
           SELECT m.user_id, m.role
           FROM user_account_memberships m
           WHERE m.account_id = $1
             AND m.user_id = $2
         ),
         fallback_memberships AS (
           SELECT u.id AS user_id, u.role
           FROM users u
           WHERE u.account_id = $1
             AND u.id = $2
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
         SELECT u.id, u.email, u.first_name, u.can_use_app, memberships.role
         FROM memberships
         JOIN users u ON u.id = memberships.user_id
         LIMIT 1`,
        [accountId, userId]
      );

      if (memberResult.rows.length === 0) {
        throw new BadRequestError('User is not a member of this account');
      }

      const member = memberResult.rows[0];
      if (member.can_use_app === false) {
        throw new BadRequestError('Enable app access before sending a portal invite');
      }

      const invitation = await sendPortalInvite({
        userId,
        email: member.email,
        firstName: member.first_name || '',
        accountId,
        accountName: account.name,
        createdByUserId: payload.createdByUserId || null,
      });

      return {
        userId,
        invitation,
      };
    } finally {
      client.release();
    }
  }
}

export { buildPlaceholderEmail, isPlaceholderEmail, normalizeEmail };
