import { randomUUID } from 'node:crypto';
import { config } from '../../config/env.ts';
import { AccountProvisioningService } from './account-provisioning.service.js';
import { EmailIntegrationService } from './email-integration.service.js';
import { hashPassword, createPasswordResetToken } from './auth.service.js';
import { User } from '../models/User.js';
import { BadRequestError } from '../../utils/errors.ts';
import { UserPortalInvitation } from '../models/UserPortalInvitation.js';
import { logger } from '../../utils/logger.ts';

function normalizeText(value) {
  return String(value || '').trim();
}

function normalizeEmail(value) {
  return normalizeText(value).toLowerCase();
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

function buildConfirmationEmail({ firstName, actionLink }) {
  const safeName = escapeHtml(firstName || 'there');
  const safeLink = escapeHtml(actionLink);

  return `
    <p>Hi ${safeName},</p>
    <p>Welcome to WiseCall. Please confirm your email address to finish activating your account.</p>
    <p>
      <a href="${safeLink}" style="display:inline-block;padding:12px 18px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
        Confirm your email
      </a>
    </p>
    <p>If the button does not work, copy and paste this link into your browser:</p>
    <p><a href="${safeLink}">${safeLink}</a></p>
    <p>If you did not request this account, you can safely ignore this email.</p>
  `;
}

function buildResetEmail({ actionLink }) {
  const safeLink = escapeHtml(actionLink);

  return `
    <p>We received a request to reset your WiseCall password.</p>
    <p>
      <a href="${safeLink}" style="display:inline-block;padding:12px 18px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
        Reset your password
      </a>
    </p>
    <p>If the button does not work, copy and paste this link into your browser:</p>
    <p><a href="${safeLink}">${safeLink}</a></p>
    <p>If you did not request a password reset, you can ignore this email.</p>
  `;
}

/** Place a new sign-up's tenant on a server that takes sign-ups. */
async function provisionSignupTenant(accountId) {
  try {
    const { provisionTenant } = await import('../../pbx/asterisk/tenant/tenant-provisioning.service.js');
    await provisionTenant({ accountId, forSignup: true });
  } catch (error) {
    logger.warn({ error: error.message, accountId }, 'Sign-up tenant was not provisioned');
  }
}

async function assertEmailDeliveryReady() {
  const status = await EmailIntegrationService.getStatus();
  if (!status.configured) {
    throw new BadRequestError('Platform email delivery is not configured yet');
  }
  if (!status.connected) {
    throw new BadRequestError('Platform email delivery is not connected yet');
  }
  if (Array.isArray(status.missingScopes) && status.missingScopes.length > 0) {
    throw new BadRequestError(`Platform email delivery is missing required scopes: ${status.missingScopes.join(', ')}`);
  }
}

export class PublicAuthService {
  static async register(payload = {}) {
    const firstName = normalizeText(payload.firstName);
    const lastName = normalizeText(payload.lastName);
    const companyName = normalizeText(payload.companyName);
    const email = normalizeEmail(payload.email);
    const password = String(payload.password || '');
    const phone = normalizeText(payload.phone);
    const addressLine1 = normalizeText(payload.addressLine1);
    const addressLine2 = normalizeText(payload.addressLine2);
    const city = normalizeText(payload.city);
    const state = normalizeText(payload.state);
    const postalCode = normalizeText(payload.postalCode);
    const country = normalizeText(payload.country || 'United States');

    if (!firstName) throw new BadRequestError('First name is required');
    if (!lastName) throw new BadRequestError('Last name is required');
    if (!companyName) throw new BadRequestError('Company name is required');
    if (!email) throw new BadRequestError('Email is required');
    if (password.length < 8) throw new BadRequestError('Password must be at least 8 characters');
    if (!phone) throw new BadRequestError('Phone is required');
    if (!addressLine1) throw new BadRequestError('Address line 1 is required');
    if (!city) throw new BadRequestError('City is required');
    if (!state) throw new BadRequestError('State is required');
    if (!postalCode) throw new BadRequestError('ZIP / Postal is required');
    if (!country) throw new BadRequestError('Country is required');

    const existing = await User.findAuthByEmail(email);
    if (existing) {
      throw new BadRequestError('An account with this email already exists');
    }

    // Self-hosted auth: create the owner directly with a bcrypt password hash (the user chose
    // their password at signup). The account + site + owner row are provisioned in one txn.
    const ownerId = randomUUID();
    const passwordHash = await hashPassword(password);
    const acceptedAt = new Date();

    const { accountId } = await AccountProvisioningService.createSelfServiceAccountWithOwner({
      account: {
        name: companyName,
        billingEmail: email,
        phone,
        addressLine1,
        addressLine2,
        city,
        state,
        postalCode,
        country,
        subscriptionTier: 'free',
        tosAcceptedAt: acceptedAt,
        privacyAcceptedAt: acceptedAt,
        tosVersion: 'v1',
        privacyVersion: 'v1',
      },
      site: {
        name: 'Main',
      },
      owner: {
        id: ownerId,
        email,
        firstName,
        lastName,
        passwordHash,
      },
    });

    // The account exists from here on: tenant or email trouble is logged, not returned, so
    // the person can log in and an admin can finish setup (the account shows "No tenant").
    await provisionSignupTenant(accountId);

    try {
      await EmailIntegrationService.sendEmail({
        to: email,
        subject: 'Welcome to WiseCall',
        htmlBody: buildConfirmationEmail({
          firstName,
          actionLink: buildFrontendUrl('/login?confirmed=1'),
        }),
      });
    } catch (error) {
      logger.warn({ error: error.message, accountId }, 'Sign-up welcome email failed');
    }

    return {
      email,
    };
  }

  static async sendPasswordReset(payload = {}) {
    const email = normalizeEmail(payload.email);
    if (!email) {
      throw new BadRequestError('Email is required');
    }

    await assertEmailDeliveryReady();

    // Do not reveal whether the email exists. If it does, mint a single-use reset token and
    // email a link to our own /reset-password page.
    const user = await User.findAuthByEmail(email);
    if (!user) {
      return { email };
    }

    const rawToken = await createPasswordResetToken(user.id);
    const actionLink = buildFrontendUrl(`/reset-password?token=${encodeURIComponent(rawToken)}`);

    await EmailIntegrationService.sendEmail({
      to: email,
      subject: 'Reset your WiseCall password',
      htmlBody: buildResetEmail({ actionLink }),
    });

    return { email };
  }

  static async markInvitationAccepted(email) {
    return UserPortalInvitation.markAcceptedByEmail(email);
  }
}
