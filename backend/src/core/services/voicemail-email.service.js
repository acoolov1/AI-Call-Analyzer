import { config } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { query } from '../../config/database.js';
import { EmailIntegrationService } from './email-integration.service.js';
import { VoicemailMessage } from '../models/VoicemailMessage.js';
import { UserExtension } from '../models/UserExtension.js';
import { User } from '../models/User.js';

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

function sanitizeCallerId(callerId) {
  const raw = String(callerId || '').trim();
  if (!raw) return 'Unknown caller';
  return raw;
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatReceivedAt(iso, timezone) {
  if (!iso) return 'Unknown time';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'UTC',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

function buildVoicemailEmailBody({
  firstName,
  callerId,
  mailbox,
  receivedAtFormatted,
  durationFormatted,
  transcript,
  ctaUrl,
}) {
  const safeName = escapeHtml(firstName || 'there');
  const safeCaller = escapeHtml(callerId);
  const safeMailbox = escapeHtml(mailbox);
  const safeReceived = escapeHtml(receivedAtFormatted);
  const safeDuration = escapeHtml(durationFormatted);
  const safeTranscript = escapeHtml(transcript).replace(/\n/g, '<br>');
  const safeCta = escapeHtml(ctaUrl);

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #111827; line-height: 1.5;">
      <p>Hi ${safeName},</p>
      <p>You have a new voicemail.</p>

      <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:12px 0 16px 0;">
        <tr>
          <td style="padding:4px 16px 4px 0;color:#6b7280;font-size:13px;">From</td>
          <td style="padding:4px 0;font-size:14px;font-weight:600;">${safeCaller}</td>
        </tr>
        <tr>
          <td style="padding:4px 16px 4px 0;color:#6b7280;font-size:13px;">Extension</td>
          <td style="padding:4px 0;font-size:14px;">${safeMailbox}</td>
        </tr>
        <tr>
          <td style="padding:4px 16px 4px 0;color:#6b7280;font-size:13px;">Received</td>
          <td style="padding:4px 0;font-size:14px;">${safeReceived}</td>
        </tr>
        <tr>
          <td style="padding:4px 16px 4px 0;color:#6b7280;font-size:13px;">Duration</td>
          <td style="padding:4px 0;font-size:14px;">${safeDuration}</td>
        </tr>
      </table>

      <div style="font-size:13px;color:#374151;font-weight:600;margin-bottom:6px;">Transcript</div>
      <blockquote style="margin:0 0 8px 0;padding:12px 14px;border-left:3px solid #4f46e5;background:#f9fafb;border-radius:4px;font-size:14px;color:#1f2937;white-space:pre-wrap;">${safeTranscript}</blockquote>
      <p style="font-size:12px;color:#6b7280;margin:0 0 20px 0;">Auto-transcribed. May contain errors.</p>

      <p>
        <a href="${safeCta}" style="display:inline-block;padding:10px 16px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;font-size:14px;">
          Listen in WiseCall
        </a>
      </p>

      <p style="font-size:12px;color:#9ca3af;margin-top:24px;">
        You are receiving this because email notifications are enabled for voicemails on your account.
      </p>
    </div>
  `;
}

async function loadUserSafe(userId) {
  if (!userId) return null;
  try {
    return await User.findById(userId);
  } catch {
    return null;
  }
}

async function buildRecipientFromAssignment(extensionId) {
  if (!extensionId) return null;
  const assigned = await UserExtension.findPrimaryForExtension(extensionId);
  const email = String(assigned?.email || '').trim();
  if (!assigned || !email) return null;
  const user = await loadUserSafe(assigned.userId);
  return {
    userId: assigned.userId,
    email,
    firstName: assigned.firstName || user?.firstName || '',
    // Empty when the user has no timezone set; the account timezone is applied as fallback at send time.
    timezone: String(user?.timezone || '').trim(),
    source: 'assigned',
  };
}

async function buildRecipientFromUserId(userId) {
  if (!userId) return null;
  const user = await loadUserSafe(userId);
  const email = String(user?.email || '').trim();
  if (!user || !email) return null;
  return {
    userId: user.id,
    email,
    firstName: user.firstName || '',
    // Empty when the user has no timezone set; the account timezone is applied as fallback at send time.
    timezone: String(user.timezone || '').trim(),
    source: 'extra',
  };
}

async function buildRecipientFromExtensionEmail(extensionId) {
  if (!extensionId) return null;
  try {
    const r = await query(
      `SELECT type, voicemail_to_email FROM extensions WHERE id = $1 LIMIT 1`,
      [extensionId]
    );
    // Per design, voicemail_to_email is only used for non-user extensions. For user-type
    // extensions the assigned user is the canonical destination via the 'assigned' channel,
    // so any stale per-extension override is intentionally ignored here.
    const row = r.rows[0];
    const extType = String(row?.type || 'user').trim();
    if (extType === 'user') return null;
    const email = String(row?.voicemail_to_email || '').trim();
    if (!email) return null;
    return {
      userId: null,
      email,
      firstName: '',
      // Department/non-user mailbox: no user timezone, so the account timezone is applied at send time.
      timezone: '',
      source: 'extension_mail',
    };
  } catch (err) {
    logger.error(
      { extensionId, error: err?.message },
      'Failed to load extension voicemail_to_email'
    );
    return null;
  }
}

/**
 * Resolves the account's display timezone for the voicemail email "Received" line.
 * Mirrors the app convention (see home-summary.resolveHomeTimeZone): the representative
 * WiseCall user's set timezone (owner > admin > user), then the PBX timezone, then UTC.
 * Used as the fallback for recipients that have no user timezone of their own
 * (e.g. department / voicemail_to_email mailboxes).
 */
async function resolveAccountTimezone(accountId, freepbxSettings = {}) {
  try {
    if (accountId) {
      const r = await query(
        `SELECT timezone
         FROM users
         WHERE account_id = $1
           AND timezone IS NOT NULL
           AND btrim(timezone) <> ''
         ORDER BY CASE role
                    WHEN 'account_owner' THEN 0
                    WHEN 'account_admin' THEN 1
                    ELSE 2
                  END,
                  created_at ASC
         LIMIT 1`,
        [accountId]
      );
      const userTz = String(r.rows[0]?.timezone || '').trim();
      if (userTz) return userTz;
    }
  } catch (err) {
    logger.error(
      { accountId, error: err?.message },
      'Failed to resolve account timezone for voicemail email; falling back'
    );
  }

  const pbxTz = String(freepbxSettings?.pbx_timezone || '').trim();
  if (pbxTz) return pbxTz;

  return 'UTC';
}

function dedupeRecipients(list) {
  const seen = new Set();
  const out = [];
  for (const r of list) {
    if (!r) continue;
    const key = String(r.email || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

export class VoicemailEmailService {
  static async maybeSendVoicemailEmail({ vm, accountId, freepbxSettings }) {
    if (!vm || !vm.id) return { sent: false, reason: 'missing_vm' };

    const settings = freepbxSettings || {};

    if (settings.voicemail_email_enabled !== true) {
      return { sent: false, reason: 'disabled' };
    }

    // Voicemail emails embed the Whisper transcript in the body (and bail with
    // empty_transcript below if it's missing). If transcription is disabled for
    // the account there will never be a transcript, so short-circuit here with
    // a clearer reason than 'empty_transcript' for log analysis.
    if (settings.voicemail_transcription_enabled === false) {
      return { sent: false, reason: 'transcription_disabled' };
    }

    const watermark = settings.voicemail_email_enabled_at;
    if (!watermark) {
      logger.info(
        { id: vm.id, accountId },
        'Voicemail email watermark missing; skipping notification'
      );
      return { sent: false, reason: 'no_watermark' };
    }

    const receivedAt = vm.receivedAt ? new Date(vm.receivedAt) : null;
    const watermarkDate = new Date(watermark);
    if (
      !receivedAt
      || Number.isNaN(receivedAt.getTime())
      || Number.isNaN(watermarkDate.getTime())
      || receivedAt < watermarkDate
    ) {
      return { sent: false, reason: 'before_watermark' };
    }

    if (vm.emailSentAt) {
      return { sent: false, reason: 'already_sent' };
    }

    const transcript = String(vm.transcript || '').trim();
    if (!transcript) {
      return { sent: false, reason: 'empty_transcript' };
    }

    const [assignedRecipient, extraRecipient, extensionRecipient, accountTimezone] = await Promise.all([
      buildRecipientFromAssignment(vm.extensionId),
      buildRecipientFromUserId(settings.voicemail_email_extra_user_id || null),
      buildRecipientFromExtensionEmail(vm.extensionId),
      resolveAccountTimezone(accountId || vm.accountId || null, settings),
    ]);

    const recipients = dedupeRecipients([assignedRecipient, extraRecipient, extensionRecipient]);
    if (recipients.length === 0) {
      logger.info(
        { id: vm.id, accountId, extensionId: vm.extensionId },
        'No eligible recipients for voicemail email; skipping'
      );
      return { sent: false, reason: 'no_recipient' };
    }

    const callerId = sanitizeCallerId(vm.callerId);
    const mailbox = String(vm.mailbox || '').trim() || 'voicemail';
    const subject = `New voicemail at extension ${mailbox} from ${callerId}`;
    const ctaUrl = buildFrontendUrl('/voicemail');

    let successCount = 0;
    for (const recipient of recipients) {
      try {
        const displayTimezone = String(recipient.timezone || '').trim() || accountTimezone;
        const htmlBody = buildVoicemailEmailBody({
          firstName: recipient.firstName,
          callerId,
          mailbox,
          receivedAtFormatted: formatReceivedAt(vm.receivedAt, displayTimezone),
          durationFormatted: formatDuration(vm.durationSeconds),
          transcript,
          ctaUrl,
        });

        await EmailIntegrationService.sendEmail({
          to: recipient.email,
          subject,
          htmlBody,
        });

        successCount += 1;
        logger.info(
          { id: vm.id, accountId, to: recipient.email, source: recipient.source },
          'Voicemail notification email sent'
        );
      } catch (err) {
        logger.error(
          { id: vm.id, accountId, to: recipient.email, source: recipient.source, error: err?.message },
          'Voicemail notification email send failed for recipient (non-fatal)'
        );
      }
    }

    if (successCount === 0) {
      return { sent: false, reason: 'all_sends_failed' };
    }

    const stampScope = accountId ? { accountId } : { accountId: vm.accountId || null };
    await VoicemailMessage.update(vm.id, stampScope, { emailSentAt: new Date() });

    return { sent: true, recipientCount: successCount };
  }
}
