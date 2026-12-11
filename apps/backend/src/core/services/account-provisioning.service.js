import { randomUUID } from 'node:crypto';
import { getPool } from '../../config/database.ts';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors.ts';
import { UserPortalInvitation } from '../models/UserPortalInvitation.js';
import { EmailIntegrationService } from './email-integration.service.js';
import { createPasswordResetToken } from './auth.service.js';
import { config } from '../../config/env.ts';
import { logger } from '../../utils/logger.ts';
import { ACCOUNT_ROLES } from '../../utils/roles.ts';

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

function buildAddedToAccountEmail({ firstName, accountName, loginLink }) {
  const safeName = escapeHtml(firstName || 'there');
  const safeAccountName = escapeHtml(accountName || 'an account');
  const safeLink = escapeHtml(loginLink);

  return `
    <p>Hi ${safeName},</p>
    <p>You have been added to ${safeAccountName} in WiseCall.</p>
    <p>Sign in with your usual WiseCall login; you can switch between your accounts from the sidebar.</p>
    <p>
      <a href="${safeLink}" style="display:inline-block;padding:12px 18px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
        Sign in
      </a>
    </p>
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

async function emailInUse(email) {
  const result = await getPool().query('SELECT 1 FROM users WHERE lower(email) = lower($1) LIMIT 1', [email]);
  return result.rows.length > 0;
}

/** The person who already has this email, locked so they can't be deleted while being added. */
async function findPersonByEmail(client, email) {
  const result = await client.query(
    `SELECT id, first_name, platform_role, (password_hash IS NOT NULL) AS has_password
     FROM users
     WHERE lower(email) = lower($1)
     FOR SHARE`,
    [email]
  );
  return result.rows[0] || null;
}

async function hasOwner(client, accountId) {
  const result = await client.query(
    `SELECT 1 FROM user_account_memberships WHERE account_id = $1 AND role = 'account_owner' LIMIT 1`,
    [accountId]
  );
  return result.rows.length > 0;
}

/** A new person. Account role, site and access go on their membership. */
async function insertUserRow(client, payload) {
  await client.query(
    `INSERT INTO users (id, email, first_name, last_name, password_hash, timezone, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'active', NOW(), NOW())`,
    [
      payload.id,
      payload.email,
      payload.firstName || null,
      payload.lastName || null,
      payload.passwordHash || null,
      payload.timezone || 'UTC',
    ]
  );
}

/** Add a membership; false when the person is already in the account. */
async function insertMembershipRow(client, payload) {
  const result = await client.query(
    `INSERT INTO user_account_memberships (user_id, account_id, site_id, role, status, can_use_app, is_default, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'active', $5, $6, NOW(), NOW())
     ON CONFLICT (user_id, account_id) DO NOTHING`,
    [payload.userId, payload.accountId, payload.siteId || null, payload.role, payload.canUseApp !== false, payload.isDefault === true]
  );
  return result.rowCount === 1;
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
      phone,
      address_line1,
      address_line2,
      city,
      state,
      postal_code,
      country,
      subscription_tier,
      billing_settings,
      tos_accepted_at,
      privacy_accepted_at,
      tos_version,
      privacy_version,
      created_at,
      updated_at
    ) VALUES (
      $1, $2, COALESCE($3, 'active'), $4, $5, $6, $7, $8, $9, $10,
      COALESCE($11, 'free'), COALESCE($12::jsonb, '{}'::jsonb), $13, $14, $15, $16, NOW(), NOW()
    )
    RETURNING id`,
    [
      accountName,
      accountSlug,
      payload.account?.status || 'active',
      payload.account?.phone || null,
      payload.account?.addressLine1 || null,
      payload.account?.addressLine2 || null,
      payload.account?.city || null,
      payload.account?.state || null,
      payload.account?.postalCode || null,
      payload.account?.country || null,
      payload.account?.subscriptionTier || 'free',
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
  const { owner } = payload;
  const shell = await provisionAccountShell(client, payload);

  await insertUserRow(client, {
    id: owner.id,
    email: owner.email,
    firstName: owner.firstName,
    lastName: owner.lastName,
    passwordHash: owner.passwordHash || null,
    timezone: shell.siteTimezone || 'UTC',
  });
  await insertMembershipRow(client, {
    userId: owner.id,
    accountId: shell.accountId,
    siteId: shell.siteId,
    role: 'account_owner',
    canUseApp: owner.canUseApp,
    isDefault: true,
  });

  return {
    accountId: shell.accountId,
    siteId: shell.siteId,
    accountName: shell.accountName,
    ownerId: owner.id,
  };
}

async function withTransaction(work) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function buildInviteActionLink(userId) {
  // Self-hosted: mint a single-use password-reset token and point at our own reset page,
  // where the user sets their initial password.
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

/**
 * Send a portal invite after the user has been committed. Email trouble doesn't undo the
 * user: it comes back as a warning so the invite can be resent from the member list.
 */
async function trySendPortalInvite(invite) {
  try {
    await sendPortalInvite(invite);
    return null;
  } catch (error) {
    logger.warn({ error: error.message, userId: invite.userId }, 'Portal invite email failed');
    return `The portal invite email could not be sent (${error.message}). Resend it from the user list.`;
  }
}

async function sendAddedToAccountEmail({ email, firstName, accountName }) {
  await EmailIntegrationService.sendEmail({
    to: email,
    subject: `You have been added to ${accountName} in WiseCall`,
    htmlBody: buildAddedToAccountEmail({ firstName, accountName, loginLink: buildFrontendUrl('/login') }),
  });
}

/** Like trySendPortalInvite: the membership stands even if the email can't be sent. */
async function trySendAddedToAccountEmail(notice) {
  try {
    await sendAddedToAccountEmail(notice);
    return null;
  } catch (error) {
    logger.warn({ error: error.message, userId: notice.userId }, 'Added-to-account email failed');
    return `The email letting them know could not be sent (${error.message}).`;
  }
}

/**
 * Ownership decisions (making, transferring or changing the owner) belong to the owner, or to
 * platform staff; users.edit alone isn't enough. `actor` is { userId, isPlatformStaff }.
 */
export function assertMayActForOwner(actor, ownerUserId, message) {
  if (actor?.isPlatformStaff) return;
  if (ownerUserId && actor?.userId === ownerUserId) return;
  throw new ForbiddenError(message);
}

export class AccountProvisioningService {
  /**
   * Console: create an account with its owner. Owners without portal access may have no
   * email (an internal placeholder is stored); with portal access they get an invite to set
   * their password.
   */
  static async createAccountWithOwner(payload = {}) {
    const accountName = String(payload.account?.name || '').trim();
    const ownerFirstName = String(payload.owner?.firstName || '').trim();
    const ownerLastName = String(payload.owner?.lastName || '').trim();
    const ownerEmail = normalizeEmail(payload.owner?.email);
    const canUseApp = payload.owner?.canUseApp === true;

    if (!accountName) throw new BadRequestError('Account name is required');
    if (!ownerFirstName || !ownerLastName) throw new BadRequestError('Owner first and last name are required');
    if (canUseApp && !ownerEmail) throw new BadRequestError('Owner email is required for portal access');
    if (ownerEmail && await emailInUse(ownerEmail)) {
      throw new BadRequestError('A user with this email already exists');
    }

    const ownerId = randomUUID();
    const created = await withTransaction((client) => provisionAccountWithOwner(client, {
      account: { ...payload.account, name: accountName },
      site: { ...payload.site, name: String(payload.site?.name || '').trim() || 'Main' },
      owner: {
        id: ownerId,
        email: ownerEmail || buildPlaceholderEmail(ownerId),
        firstName: ownerFirstName,
        lastName: ownerLastName,
        canUseApp,
      },
    }));

    const inviteWarning = canUseApp
      ? await trySendPortalInvite({
          userId: ownerId,
          email: ownerEmail,
          firstName: ownerFirstName,
          accountId: created.accountId,
          accountName: created.accountName,
          createdByUserId: payload.createdByUserId || null,
        })
      : null;

    return { accountId: created.accountId, siteId: created.siteId, ownerId, inviteWarning };
  }

  /** Public sign-up: the owner chose a password, so they can log in right away. */
  static async createSelfServiceAccountWithOwner(payload = {}) {
    const ownerId = String(payload.owner?.id || '').trim();
    const accountName = String(payload.account?.name || '').trim();
    const ownerEmail = normalizeEmail(payload.owner?.email);

    if (!ownerId) throw new BadRequestError('Owner id is required');
    if (!accountName) throw new BadRequestError('Account name is required');
    if (!ownerEmail) throw new BadRequestError('Owner email is required');

    const created = await withTransaction((client) => provisionAccountWithOwner(client, {
      account: { ...payload.account, name: accountName },
      site: { ...payload.site, name: String(payload.site?.name || '').trim() || 'Main' },
      owner: {
        id: ownerId,
        email: ownerEmail,
        firstName: String(payload.owner?.firstName || '').trim(),
        lastName: String(payload.owner?.lastName || '').trim(),
        canUseApp: true,
        passwordHash: payload.owner?.passwordHash || null,
      },
    }));

    return { accountId: created.accountId, siteId: created.siteId, ownerId };
  }

  /**
   * Add a person to an account. A new email creates the person: without portal access the
   * email is optional (an internal placeholder is stored); with it they're emailed an invite
   * to set their password. An email that already belongs to someone adds that person as they
   * are (name and timezone stay theirs) and lets them know.
   */
  static async createMember(payload = {}) {
    const accountId = String(payload.accountId || '').trim();
    const email = normalizeEmail(payload.email);
    const role = String(payload.role || 'user').trim();
    const canUseApp = typeof payload.canUseApp === 'boolean' ? payload.canUseApp : true;
    const firstName = String(payload.firstName || '').trim();
    const lastName = String(payload.lastName || '').trim();

    if (!accountId) throw new BadRequestError('accountId is required');
    if (!ACCOUNT_ROLES.includes(role)) throw new BadRequestError('Invalid account role');
    if (canUseApp && !email) {
      throw new BadRequestError('Email is required when App access is enabled');
    }

    const newUserId = randomUUID();
    const { account, existing } = await withTransaction(async (client) => {
      const context = await getAccountContext(client, accountId);
      if (role === 'account_owner') {
        if (await hasOwner(client, accountId)) {
          throw new BadRequestError('This account already has an owner. Use transfer ownership instead.');
        }
        assertMayActForOwner(payload.actor, null, 'Only platform staff can assign an owner');
      }
      const selectedSite = await assertSiteInAccount(client, accountId, payload.siteId || null);
      const siteId = selectedSite?.id || context.primary_site_id;
      if (!siteId) {
        throw new BadRequestError('This account does not have a site yet');
      }

      const person = email ? await findPersonByEmail(client, email) : null;
      if (person?.platform_role) {
        throw new BadRequestError('WiseCall staff can\'t be added to an account');
      }
      if (person) {
        const added = await insertMembershipRow(client, { userId: person.id, accountId, siteId, role, canUseApp, isDefault: false });
        if (!added) throw new BadRequestError('This person is already a member of this account');
        return { account: context, existing: person };
      }

      // No initial password: members with portal access set theirs from the invite link.
      await insertUserRow(client, {
        id: newUserId,
        email: email || buildPlaceholderEmail(newUserId),
        firstName,
        lastName,
        timezone: normalizeTimezone(payload.timezone, selectedSite?.timezone || context.primary_site_timezone || 'UTC'),
      });
      await insertMembershipRow(client, { userId: newUserId, accountId, siteId, role, canUseApp, isDefault: true });
      return { account: context, existing: null };
    });

    const userId = existing?.id || newUserId;
    let inviteWarning = null;
    if (canUseApp && existing?.has_password) {
      inviteWarning = await trySendAddedToAccountEmail({
        userId,
        email,
        firstName: existing.first_name,
        accountName: account.name,
      });
    } else if (canUseApp) {
      inviteWarning = await trySendPortalInvite({
        userId,
        email,
        firstName: existing ? existing.first_name : firstName,
        accountId,
        accountName: account.name,
        createdByUserId: payload.actor?.userId || null,
      });
    }
    return { userId, addedExistingUser: Boolean(existing), inviteWarning };
  }

  /** Make another member the owner; the previous owner becomes an account admin. */
  static async transferOwnership(payload = {}) {
    const accountId = String(payload.accountId || '').trim();
    const newOwnerUserId = String(payload.newOwnerUserId || '').trim();

    if (!accountId) throw new BadRequestError('accountId is required');
    if (!newOwnerUserId) throw new BadRequestError('newOwnerUserId is required');

    return withTransaction(async (client) => {
      const members = await client.query(
        `SELECT user_id, role
         FROM user_account_memberships
         WHERE account_id = $1
           AND (role = 'account_owner' OR user_id = $2)`,
        [accountId, newOwnerUserId]
      );
      const currentOwner = members.rows.find((row) => row.role === 'account_owner');
      const newOwner = members.rows.find((row) => row.user_id === newOwnerUserId);

      if (!currentOwner) {
        throw new BadRequestError('This account does not have a current owner');
      }
      assertMayActForOwner(payload.actor, currentOwner.user_id, 'Only the account owner can transfer ownership');
      if (!newOwner) {
        throw new BadRequestError('New owner must already be a member of this account');
      }
      if (currentOwner.user_id === newOwnerUserId) {
        return { currentOwnerId: currentOwner.user_id, newOwnerId: newOwnerUserId };
      }

      // Demote first: an account can hold only one owner at a time.
      await client.query(
        `UPDATE user_account_memberships
         SET role = 'account_admin', updated_at = NOW()
         WHERE account_id = $1 AND user_id = $2`,
        [accountId, currentOwner.user_id]
      );
      await client.query(
        `UPDATE user_account_memberships
         SET role = 'account_owner', updated_at = NOW()
         WHERE account_id = $1 AND user_id = $2`,
        [accountId, newOwnerUserId]
      );
      return { currentOwnerId: currentOwner.user_id, newOwnerId: newOwnerUserId };
    });
  }

  static async sendMemberPortalInvite(payload = {}) {
    const accountId = String(payload.accountId || '').trim();
    const userId = String(payload.userId || '').trim();
    if (!accountId) throw new BadRequestError('accountId is required');
    if (!userId) throw new BadRequestError('userId is required');

    const client = await getPool().connect();
    let account;
    let member;
    try {
      account = await getAccountContext(client, accountId);
      const result = await client.query(
        `SELECT u.id, u.email, u.first_name, m.can_use_app, (u.password_hash IS NOT NULL) AS has_password
         FROM user_account_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.account_id = $1 AND m.user_id = $2
         LIMIT 1`,
        [accountId, userId]
      );
      member = result.rows[0];
    } finally {
      client.release();
    }

    if (!member) {
      throw new BadRequestError('User is not a member of this account');
    }
    if (member.can_use_app === false) {
      throw new BadRequestError('Enable app access before sending a portal invite');
    }
    if (isPlaceholderEmail(member.email)) {
      throw new BadRequestError('Add an email address before sending a portal invite');
    }
    if (member.has_password) {
      throw new BadRequestError('This person already has a WiseCall login');
    }

    const invitation = await sendPortalInvite({
      userId,
      email: member.email,
      firstName: member.first_name || '',
      accountId,
      accountName: account.name,
      createdByUserId: payload.createdByUserId || null,
    });
    return { userId, invitation };
  }
}

export { buildPlaceholderEmail, isPlaceholderEmail, normalizeEmail };
