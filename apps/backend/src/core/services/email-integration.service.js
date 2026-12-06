import { config } from '../../config/env.js';
import { GoogleEmailIntegration } from '../models/GoogleEmailIntegration.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';
import { decryptString, encryptString } from '../../utils/integration-crypto.js';

const REQUIRED_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.modify',
  'openid',
  'email',
];

const SCOPE_EQUIVALENTS = {
  email: ['email', 'https://www.googleapis.com/auth/userinfo.email'],
};

function getMissingEnvVars() {
  const missing = [];

  if (!config.google.oauthClientId) {
    missing.push('GOOGLE_OAUTH_CLIENT_ID');
  }

  if (!config.google.oauthClientSecret) {
    missing.push('GOOGLE_OAUTH_CLIENT_SECRET');
  }

  if (!config.integrations.encryptionKey) {
    missing.push('INTEGRATIONS_ENCRYPTION_KEY');
  }

  return missing;
}

function normalizeScopes(scopes) {
  if (Array.isArray(scopes)) {
    return scopes.map((scope) => String(scope || '').trim()).filter(Boolean).join(' ');
  }

  return String(scopes || '')
    .split(/\s+/)
    .map((scope) => scope.trim())
    .filter(Boolean)
    .join(' ');
}

function hasRequiredScope(grantedScopes, requiredScope) {
  const acceptedScopes = SCOPE_EQUIVALENTS[requiredScope] || [requiredScope];
  return acceptedScopes.some((scope) => grantedScopes.includes(scope));
}

function base64UrlEncode(value) {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function formatFromHeader(emailAddress) {
  const safeEmail = String(emailAddress || '').trim();
  return safeEmail ? `WiseCall <${safeEmail}>` : 'WiseCall';
}

function buildMimeMessage({ from, to, subject, htmlBody }) {
  return [
    `From: ${from}`,
    `To: ${to}`,
    'Content-Type: text/html; charset="UTF-8"',
    'MIME-Version: 1.0',
    `Subject: ${subject}`,
    '',
    htmlBody,
  ].join('\r\n');
}

async function parseGoogleResponse(response) {
  const text = await response.text();
  let payload = {};

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { raw: text };
    }
  }

  if (!response.ok) {
    const errorMessage =
      payload?.error_description
      || payload?.error?.message
      || payload?.error
      || `Google request failed with status ${response.status}`;

    throw new BadRequestError(errorMessage);
  }

  return payload;
}

export class EmailIntegrationService {
  static getRequiredScopes() {
    return [...REQUIRED_SCOPES];
  }

  static async getStatus() {
    const integration = await GoogleEmailIntegration.getIntegration();
    const missingEnvVars = getMissingEnvVars();
    const scopes = integration?.scopes
      ? integration.scopes.split(/\s+/).filter(Boolean)
      : [];

    return {
      configured: missingEnvVars.length === 0,
      missingEnvVars,
      redirectUri: config.google.redirectUri,
      requiredScopes: this.getRequiredScopes(),
      connected: Boolean(integration),
      connectedEmail: integration?.emailAddress || null,
      scopes,
      missingScopes: REQUIRED_SCOPES.filter((scope) => !hasRequiredScope(scopes, scope)),
      connectedByUserId: integration?.connectedByUserId || null,
      createdAt: integration?.createdAt || null,
      updatedAt: integration?.updatedAt || null,
    };
  }

  static async saveConnection({ emailAddress, refreshToken, scopes, connectedByUserId }) {
    const trimmedEmail = String(emailAddress || '').trim().toLowerCase();
    if (!trimmedEmail) {
      throw new BadRequestError('Email address is required');
    }

    if (getMissingEnvVars().length > 0) {
      throw new BadRequestError('Google email integration environment variables are not fully configured');
    }

    const existing = await GoogleEmailIntegration.getIntegration();
    const normalizedScopes = normalizeScopes(scopes);

    let refreshTokenEncrypted = existing?.refreshTokenEncrypted || null;
    if (typeof refreshToken === 'string' && refreshToken.trim()) {
      refreshTokenEncrypted = encryptString(refreshToken.trim());
    }

    if (!refreshTokenEncrypted) {
      throw new BadRequestError('A refresh token is required for the initial Google connection');
    }

    return GoogleEmailIntegration.upsert({
      emailAddress: trimmedEmail,
      refreshTokenEncrypted,
      scopes: normalizedScopes,
      connectedByUserId,
    });
  }

  static async disconnect() {
    return GoogleEmailIntegration.deleteIntegration();
  }

  static async getAccessToken() {
    if (getMissingEnvVars().length > 0) {
      throw new BadRequestError('Google email integration environment variables are not fully configured');
    }

    const integration = await GoogleEmailIntegration.getIntegration();
    if (!integration) {
      throw new NotFoundError('Google email integration');
    }

    const refreshToken = decryptString(integration.refreshTokenEncrypted);
    const params = new URLSearchParams({
      client_id: config.google.oauthClientId,
      client_secret: config.google.oauthClientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });

    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    const payload = await parseGoogleResponse(response);
    if (!payload.access_token) {
      throw new BadRequestError('Google did not return an access token');
    }

    return {
      accessToken: payload.access_token,
      integration,
    };
  }

  static async sendEmail({ to, subject, htmlBody }) {
    const recipient = String(to || '').trim();
    if (!recipient) {
      throw new BadRequestError('Recipient email is required');
    }

    const finalSubject = String(subject || '').trim() || 'WiseCall Email Integration Test';
    const finalHtmlBody =
      String(htmlBody || '').trim()
      || '<p>This is a test email from your WiseCall Google Workspace integration.</p>';

    const { accessToken, integration } = await this.getAccessToken();
    const raw = base64UrlEncode(
      buildMimeMessage({
        from: formatFromHeader(integration.emailAddress),
        to: recipient,
        subject: finalSubject,
        htmlBody: finalHtmlBody,
      })
    );

    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
    });

    return parseGoogleResponse(response);
  }
}
