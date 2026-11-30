import { AccountSettings } from '../models/AccountSettings.js';
import { Account } from '../models/Account.js';
import { User } from '../models/User.js';
import { VoicemailMessage } from '../models/VoicemailMessage.js';
import { query as dbQuery } from '../../config/database.js';
import { logger } from '../../utils/logger.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { resolveTargetAccountId } from '../../utils/account-scope.js';
import { hasPermission, requirePermission } from '../../utils/require-permission.js';
import { computeNextRunAtUtcISO, isValidDailyHHMM, normalizeDailyHHMM } from '../../utils/retention-schedule.js';
import {
  VM_AUTO_DELETE_TYPES,
  sanitizeVmAutoDeleteTypes,
  DEFAULT_VM_AUTO_DELETE_RUN_TIME,
  VM_AUTO_DELETE_MIN_DAYS,
  VM_AUTO_DELETE_MAX_DAYS,
} from '../../utils/voicemail-auto-delete.js';

function sanitizeNonNegativeNumberOrNull(v) {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v));
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function sanitizeFreepbxForFrontend(raw) {
  if (!raw || typeof raw !== 'object') raw = {};

  return {
    enabled: Boolean(raw.enabled),
    calls_sync_enabled: Boolean(raw.calls_sync_enabled),
    integration_date: raw.integration_date || null,
    host: raw.host || '',
    port: raw.port || 8089,
    username: raw.username || '',
    tls: raw.tls !== false,
    syncIntervalMinutes: raw.syncIntervalMinutes || 10,
    hasPassword: Boolean(raw.password),
    call_history_include_inbound: raw.call_history_include_inbound !== false,
    call_history_include_outbound: raw.call_history_include_outbound !== false,
    call_history_include_internal: raw.call_history_include_internal !== false,
    mysql_host: raw.mysql_host || raw.host || '',
    mysql_port: raw.mysql_port || 3306,
    mysql_username: raw.mysql_username || '',
    mysql_database: raw.mysql_database || 'asteriskcdrdb',
    hasMysqlPassword: Boolean(raw.mysql_password),
    serverTimezone: raw.serverTimezone || '',
    pbx_timezone: raw.pbx_timezone || null,
    cdr_timezone: raw.cdr_timezone || null,
    ssh_host: raw.ssh_host || raw.host || '',
    ssh_port: raw.ssh_port || 22,
    ssh_username: raw.ssh_username || '',
    ssh_base_path: raw.ssh_base_path || '/var/spool/asterisk/monitor',
    hasSshPassword: Boolean(raw.ssh_password),
    hasSshPrivateKey: Boolean(raw.ssh_private_key),
    retention_enabled: Boolean(raw.retention_enabled),
    retention_days: Number.parseInt(String(raw.retention_days ?? 30), 10) || 30,
    retention_run_time: String(raw.retention_run_time || '02:00'),
    retention_next_run_at: raw.retention_next_run_at || null,
    retention_last_run_at: raw.retention_last_run_at || null,
    retention_last_result: raw.retention_last_result || null,
    voicemail_enabled: Boolean(raw.voicemail_enabled),
    voicemail_base_path: String(raw.voicemail_base_path || '/var/spool/asterisk/voicemail'),
    voicemail_context: String(raw.voicemail_context || 'default'),
    voicemail_folders: Array.isArray(raw.voicemail_folders)
      ? raw.voicemail_folders.map((x) => String(x || '').trim()).filter(Boolean)
      : ['INBOX', 'Old'],
    voicemail_sync_interval_minutes: Number.parseInt(String(raw.voicemail_sync_interval_minutes ?? 5), 10) || 5,
    voicemail_last_sync_at: raw.voicemail_last_sync_at || null,
    voicemail_next_sync_at: raw.voicemail_next_sync_at || null,
    voicemail_last_result: raw.voicemail_last_result || null,
    voicemail_sync_in_progress: Boolean(raw.voicemail_sync_in_progress),
    voicemail_sync_started_at: raw.voicemail_sync_started_at || null,
    // Default to true so existing accounts preserve today's behavior (always transcribe).
    voicemail_transcription_enabled:
      typeof raw.voicemail_transcription_enabled === 'boolean'
        ? raw.voicemail_transcription_enabled
        : true,
    voicemail_email_enabled: Boolean(raw.voicemail_email_enabled),
    voicemail_email_enabled_at: raw.voicemail_email_enabled_at || null,
    voicemail_email_extra_user_id: raw.voicemail_email_extra_user_id || null,
    // Per-extension-type voicemail auto-delete. Absent = OFF (no implicit defaults).
    voicemail_auto_delete_enabled: Boolean(raw.voicemail_auto_delete_enabled),
    voicemail_auto_delete_run_time: String(raw.voicemail_auto_delete_run_time || DEFAULT_VM_AUTO_DELETE_RUN_TIME),
    voicemail_auto_delete_types: sanitizeVmAutoDeleteTypes(raw.voicemail_auto_delete_types),
    voicemail_auto_delete_next_run_at: raw.voicemail_auto_delete_next_run_at || null,
    voicemail_auto_delete_last_run_at: raw.voicemail_auto_delete_last_run_at || null,
    voicemail_auto_delete_last_result: raw.voicemail_auto_delete_last_result || null,
    graphql_client_id: raw.graphql_client_id || '',
    hasGraphqlClientSecret: Boolean(raw.graphql_client_secret),
    graphql_tls: Boolean(raw.graphql_tls),
    graphql_host: raw.graphql_host || '',
    graphql_port: raw.graphql_port || '',
    // --- Webphone (WebRTC softphone), per-account ---
    webphone_enabled: Boolean(raw.webphone_enabled),
    webphone_extension: raw.webphone_extension || '',
    webphone_sip_domain: raw.webphone_sip_domain || '',
    webphone_ws_host: raw.webphone_ws_host || '',
    webphone_ws_port: raw.webphone_ws_port || 8089,
    webphone_ws_tls: raw.webphone_ws_tls !== false,
    webphone_rtp_start: Number.parseInt(String(raw.webphone_rtp_start ?? 10000), 10) || 10000,
    webphone_rtp_end: Number.parseInt(String(raw.webphone_rtp_end ?? 20000), 10) || 20000,
    webphone_stun_override: raw.webphone_stun_override || '',
    hasWebphoneSipSecret: Boolean(raw.webphone_sip_secret),
    webphone_provisioned_at: raw.webphone_provisioned_at || null,
    webphone_status: raw.webphone_status || null,
    // Desk-extension pairing
    webphone_pair_enabled: Boolean(raw.webphone_pair_enabled),
    webphone_paired_extension: raw.webphone_paired_extension || null,
    webphone_paired_at: raw.webphone_paired_at || null,
  };
}

function sanitizeOpenaiForFrontend(raw) {
  if (!raw || typeof raw !== 'object') raw = {};

  const parsePrice = (v) => {
    if (v === null || v === undefined) return null;
    const n = typeof v === 'number' ? v : Number.parseFloat(String(v));
    if (!Number.isFinite(n) || n < 0) return null;
    return n;
  };

  const whisperPricePerMinute = parsePrice(raw.whisper_price_per_minute ?? raw.whisperPricePerMinute ?? null);
  const whisperOurPricePerMinute = parsePrice(raw.whisper_our_price_per_minute ?? raw.whisperOurPricePerMinute ?? null);
  const whisperPricePerMinuteDisplay = raw.whisper_price_per_minute_display ?? raw.whisperPricePerMinuteDisplay ?? null;
  const whisperOurPricePerMinuteDisplay = raw.whisper_our_price_per_minute_display ?? raw.whisperOurPricePerMinuteDisplay ?? null;

  return {
    enabled: Boolean(raw.enabled),
    whisperModel: raw.whisper_model || raw.whisperModel || 'whisper-1',
    gptModel: raw.gpt_model || raw.gptModel || 'gpt-4o-mini',
    hasApiKey: Boolean(raw.api_key),
    analysisPrompt: raw.analysis_prompt || raw.analysisPrompt || '',
    whisperPricePerMinute,
    whisperOurPricePerMinute,
    whisperPricePerMinuteDisplay: typeof whisperPricePerMinuteDisplay === 'string' ? whisperPricePerMinuteDisplay : null,
    whisperOurPricePerMinuteDisplay: typeof whisperOurPricePerMinuteDisplay === 'string' ? whisperOurPricePerMinuteDisplay : null,
  };
}

function sanitizeBillingForFrontend(raw) {
  if (!raw || typeof raw !== 'object') raw = {};
  return {
    basePlanMonthlyChargeUsd: sanitizeNonNegativeNumberOrNull(
      raw.base_plan_monthly_charge_usd ?? raw.basePlanMonthlyChargeUsd ?? null
    ),
    basePlanIncludedAudioHours: sanitizeNonNegativeNumberOrNull(
      raw.base_plan_included_audio_hours ?? raw.basePlanIncludedAudioHours ?? null
    ),
  };
}

function sanitizeTwilioForFrontend(raw) {
  const defaults = {
    forwardingEnabled: true,
    forwardPhoneNumber: '',
    recordingEnabled: true,
    callTimeout: 30,
    customGreeting: '',
    playRecordingBeep: true,
    maxRecordingLength: 3600,
    finishOnKey: '#',
    afterHoursMessage: '',
    recordingMode: 'record-from-answer',
  };
  return { ...defaults, ...(raw || {}) };
}

function sanitizeProvisionForFrontend(raw) {
  if (!raw || typeof raw !== 'object') raw = {};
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

function formatForFrontend(acctSettings) {
  return {
    accountId: acctSettings.accountId,
    accountName: acctSettings.accountName || '',
    freepbxSettings: sanitizeFreepbxForFrontend(acctSettings.freepbxSettings),
    openaiSettings: sanitizeOpenaiForFrontend(acctSettings.openaiSettings),
    billingSettings: sanitizeBillingForFrontend(acctSettings.billingSettings),
    twilioSettings: sanitizeTwilioForFrontend(acctSettings.twilioSettings),
    provisionSettings: sanitizeProvisionForFrontend(acctSettings.provisionSettings),
  };
}

export class AccountSettingsController {
  /**
   * GET /api/v1/account/settings
   * Returns all account-level settings for the resolved account.
   * Super admin can pass ?accountId=X to read another account's settings.
   */
  static async getSettings(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const acctSettings = await AccountSettings.getByAccountId(accountId);
      if (!acctSettings) {
        throw new NotFoundError('Account');
      }

      const canViewTwilio = await hasPermission(req, 'twilio_settings.view');
      const canViewFreepbx = await hasPermission(req, 'freepbx_integration.view');
      const canViewOpenai = await hasPermission(req, 'openai_integration.view');
      const canViewBilling = await hasPermission(req, 'billing.view');
      const canViewProvision = await hasPermission(req, 'yealink_provision.view');

      if (!canViewTwilio && !canViewFreepbx && !canViewOpenai && !canViewBilling && !canViewProvision) {
        throw new ForbiddenError('You do not have permission to view account settings');
      }

      res.json({
        success: true,
        data: {
          accountId: acctSettings.accountId,
          accountName: acctSettings.accountName || '',
          freepbxSettings: canViewFreepbx ? sanitizeFreepbxForFrontend(acctSettings.freepbxSettings) : {},
          openaiSettings: canViewOpenai ? sanitizeOpenaiForFrontend(acctSettings.openaiSettings) : {},
          billingSettings: canViewBilling ? sanitizeBillingForFrontend(acctSettings.billingSettings) : {},
          twilioSettings: canViewTwilio ? sanitizeTwilioForFrontend(acctSettings.twilioSettings) : {},
          provisionSettings: canViewProvision ? sanitizeProvisionForFrontend(acctSettings.provisionSettings) : {},
        },
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Error fetching account settings');
      next(error);
    }
  }

  /**
   * PATCH /api/v1/account/settings
   * Updates account-level settings. Super admin only.
   * Accepts ?accountId=X to update another account's settings.
   */
  static async updateSettings(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const { twilioSettings, freepbxSettings, openaiSettings, billingSettings, provisionSettings } = req.body;
      const requestedSections = [
        twilioSettings !== undefined,
        freepbxSettings !== undefined,
        openaiSettings !== undefined,
        billingSettings !== undefined,
        provisionSettings !== undefined,
      ].filter(Boolean).length;
      if (requestedSections === 0) {
        throw new BadRequestError('No account settings changes were provided');
      }

      const current = await AccountSettings.getByAccountId(accountId);
      if (!current) {
        throw new NotFoundError('Account');
      }

      const rawFreePbxSettings = current.freepbxSettings || {};
      const rawOpenAISettings = current.openaiSettings || {};
      const patch = {};
      // Set inside the FreePBX branch if the voicemail_transcription_enabled flag transitioned.
      // Used after the save succeeds to bulk-flip voicemail_messages rows into/out of
      // the 'transcription_disabled' status so the 30s processing tick either stops
      // transcribing them (toggle off) or picks them up again (toggle on).
      let transcriptionTransition = null; // 'enabled' | 'disabled' | null

      if (twilioSettings !== undefined) {
        await requirePermission(req, 'twilio_settings.edit');
      }
      if (freepbxSettings !== undefined) {
        await requirePermission(req, 'freepbx_integration.edit');
      }
      if (openaiSettings !== undefined) {
        await requirePermission(req, 'openai_integration.edit');
      }
      if (billingSettings !== undefined) {
        await requirePermission(req, 'billing.edit');
      }
      if (provisionSettings !== undefined) {
        const canEditProvision = await hasPermission(req, 'yealink_provision.edit');
        if (!canEditProvision) {
          throw new BadRequestError('You do not have permission to update provision settings');
        }
      }

      // --- Twilio ---
      if (twilioSettings !== undefined) {
        const validKeys = [
          'forwardingEnabled', 'forwardPhoneNumber', 'recordingEnabled', 'callTimeout',
          'customGreeting', 'playRecordingBeep', 'maxRecordingLength', 'finishOnKey',
          'afterHoursMessage', 'recordingMode',
        ];
        const invalidKeys = Object.keys(twilioSettings).filter((k) => !validKeys.includes(k));
        if (invalidKeys.length > 0) {
          throw new BadRequestError(`Invalid Twilio settings keys: ${invalidKeys.join(', ')}`);
        }
        if (twilioSettings.callTimeout !== undefined && (twilioSettings.callTimeout < 5 || twilioSettings.callTimeout > 600)) {
          throw new BadRequestError('callTimeout must be between 5 and 600 seconds');
        }
        if (twilioSettings.maxRecordingLength !== undefined && (twilioSettings.maxRecordingLength < 60 || twilioSettings.maxRecordingLength > 14400)) {
          throw new BadRequestError('maxRecordingLength must be between 60 and 14400 seconds');
        }
        if (twilioSettings.recordingMode !== undefined && !['record-from-answer', 'record-from-ringing', 'do-not-record'].includes(twilioSettings.recordingMode)) {
          throw new BadRequestError('recordingMode must be one of: record-from-answer, record-from-ringing, do-not-record');
        }
        const baseSettings = current.twilioSettings || {};
        patch.twilioSettings = { ...sanitizeTwilioForFrontend(baseSettings), ...twilioSettings };
      }

      // --- FreePBX ---
      if (freepbxSettings !== undefined) {
        const merged = { ...rawFreePbxSettings, ...freepbxSettings };

        if (merged.port && (merged.port < 1 || merged.port > 65535)) {
          throw new BadRequestError('port must be between 1 and 65535');
        }
        if (merged.syncIntervalMinutes && merged.syncIntervalMinutes < 1) {
          throw new BadRequestError('syncIntervalMinutes must be at least 1 minute');
        }
        if (merged.ssh_port && (merged.ssh_port < 1 || merged.ssh_port > 65535)) {
          throw new BadRequestError('ssh_port must be between 1 and 65535');
        }

        // --- Webphone (WebRTC) validation ---
        if (merged.webphone_ws_port !== undefined && merged.webphone_ws_port !== null && merged.webphone_ws_port !== '') {
          const wp = Number(merged.webphone_ws_port);
          if (!Number.isFinite(wp) || wp < 1 || wp > 65535) {
            throw new BadRequestError('webphone_ws_port must be between 1 and 65535');
          }
        }
        const wpRtpStart = merged.webphone_rtp_start !== undefined && merged.webphone_rtp_start !== null && merged.webphone_rtp_start !== ''
          ? Number(merged.webphone_rtp_start) : null;
        const wpRtpEnd = merged.webphone_rtp_end !== undefined && merged.webphone_rtp_end !== null && merged.webphone_rtp_end !== ''
          ? Number(merged.webphone_rtp_end) : null;
        // Normalize an optional string setting: trims, and treats blanks plus the literal
        // strings "null"/"undefined" (which arise from String(null)) as "no value".
        const cleanOptStr = (incoming, fallback) => {
          const pick = (val) => {
            if (val === undefined || val === null) return null;
            const s = String(val).trim();
            return (!s || s === 'null' || s === 'undefined') ? null : s;
          };
          return incoming !== undefined ? pick(incoming) : pick(fallback);
        };
        if (wpRtpStart !== null && (!Number.isFinite(wpRtpStart) || wpRtpStart < 1 || wpRtpStart > 65535)) {
          throw new BadRequestError('webphone_rtp_start must be between 1 and 65535');
        }
        if (wpRtpEnd !== null && (!Number.isFinite(wpRtpEnd) || wpRtpEnd < 1 || wpRtpEnd > 65535)) {
          throw new BadRequestError('webphone_rtp_end must be between 1 and 65535');
        }
        if (wpRtpStart !== null && wpRtpEnd !== null && wpRtpStart > wpRtpEnd) {
          throw new BadRequestError('webphone_rtp_start must be <= webphone_rtp_end');
        }
        if (merged.webphone_extension !== undefined && merged.webphone_extension !== null && String(merged.webphone_extension).trim() !== ''
            && !/^\d{2,8}$/.test(String(merged.webphone_extension).trim())) {
          throw new BadRequestError('webphone_extension must be a numeric extension (2-8 digits)');
        }

        const retentionEnabled = Boolean(merged.retention_enabled);
        const retentionDaysRaw = merged.retention_days ?? merged.retentionDays;
        const retentionDays = retentionDaysRaw === undefined || retentionDaysRaw === null
          ? (rawFreePbxSettings.retention_days ?? 30)
          : Number.parseInt(String(retentionDaysRaw), 10);
        if (retentionEnabled) {
          if (!Number.isFinite(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
            throw new BadRequestError('retention_days must be a number between 1 and 3650');
          }
          const runTimeRaw = merged.retention_run_time ?? merged.retentionRunTime ?? '02:00';
          if (!isValidDailyHHMM(String(runTimeRaw))) {
            throw new BadRequestError('retention_run_time must be in HH:MM (24h) format');
          }
        }

        const voicemailEnabled = Boolean(merged.voicemail_enabled);
        const voicemailBasePath = String(merged.voicemail_base_path ?? rawFreePbxSettings.voicemail_base_path ?? '/var/spool/asterisk/voicemail').trim();
        const voicemailContext = String(merged.voicemail_context ?? rawFreePbxSettings.voicemail_context ?? 'default').trim() || 'default';
        const voicemailFoldersRaw = merged.voicemail_folders ?? rawFreePbxSettings.voicemail_folders ?? ['INBOX', 'Old'];
        const voicemailFolders = Array.isArray(voicemailFoldersRaw)
          ? voicemailFoldersRaw.map((x) => String(x || '').trim()).filter(Boolean) : ['INBOX', 'Old'];
        const voicemailSyncIntervalMinutes = Number.parseInt(String(merged.voicemail_sync_interval_minutes ?? rawFreePbxSettings.voicemail_sync_interval_minutes ?? 5), 10);

        // Transcription toggle. Default true to preserve existing behavior for accounts
        // created before this field existed. Track previous value so we can bulk-flip
        // voicemail_messages rows after the save (see below).
        const voicemailTranscriptionEnabled =
          typeof merged.voicemail_transcription_enabled === 'boolean'
            ? merged.voicemail_transcription_enabled
            : (typeof rawFreePbxSettings.voicemail_transcription_enabled === 'boolean'
                ? rawFreePbxSettings.voicemail_transcription_enabled
                : true);
        const wasTranscriptionEnabled =
          typeof rawFreePbxSettings.voicemail_transcription_enabled === 'boolean'
            ? rawFreePbxSettings.voicemail_transcription_enabled
            : true;
        if (voicemailTranscriptionEnabled !== wasTranscriptionEnabled) {
          transcriptionTransition = voicemailTranscriptionEnabled ? 'enabled' : 'disabled';
        }

        const voicemailEmailEnabledIncoming =
          typeof merged.voicemail_email_enabled === 'boolean'
            ? merged.voicemail_email_enabled
            : Boolean(rawFreePbxSettings.voicemail_email_enabled);
        // Email requires transcription — enforce it at the API layer too, not just in UI.
        const voicemailEmailEnabled =
          voicemailEnabled && voicemailTranscriptionEnabled && voicemailEmailEnabledIncoming;
        const wasEmailEnabled = Boolean(rawFreePbxSettings.voicemail_email_enabled);
        const previousEmailEnabledAt = rawFreePbxSettings.voicemail_email_enabled_at || null;
        const voicemailEmailEnabledAt = voicemailEmailEnabled
          ? (wasEmailEnabled && previousEmailEnabledAt ? previousEmailEnabledAt : new Date().toISOString())
          : (previousEmailEnabledAt ?? null);

        let voicemailEmailExtraUserId =
          freepbxSettings.voicemail_email_extra_user_id !== undefined
            ? freepbxSettings.voicemail_email_extra_user_id
            : (rawFreePbxSettings.voicemail_email_extra_user_id ?? null);
        if (voicemailEmailExtraUserId !== null && voicemailEmailExtraUserId !== undefined) {
          const candidate = String(voicemailEmailExtraUserId).trim();
          if (!candidate) {
            voicemailEmailExtraUserId = null;
          } else {
            const membershipResult = await dbQuery(
              `SELECT 1
               FROM users u
               LEFT JOIN user_account_memberships m
                 ON m.user_id = u.id AND m.account_id = $1
               WHERE u.id = $2
                 AND (u.account_id = $1 OR m.user_id IS NOT NULL)
               LIMIT 1`,
              [accountId, candidate]
            );
            if (membershipResult.rows.length === 0) {
              throw new BadRequestError('voicemail_email_extra_user_id must be a user in this account');
            }
            voicemailEmailExtraUserId = candidate;
          }
        }

        if (voicemailEnabled) {
          if (!voicemailBasePath.startsWith('/')) throw new BadRequestError('voicemail_base_path must be an absolute path');
          if (!/^[A-Za-z0-9_-]+$/.test(voicemailContext)) throw new BadRequestError('voicemail_context must be alphanumeric (plus _ or -)');
          if (!Array.isArray(voicemailFolders) || voicemailFolders.length === 0) throw new BadRequestError('voicemail_folders must be a non-empty array');
          if (!Number.isFinite(voicemailSyncIntervalMinutes) || voicemailSyncIntervalMinutes < 1 || voicemailSyncIntervalMinutes > 1440) {
            throw new BadRequestError('voicemail_sync_interval_minutes must be between 1 and 1440');
          }
        }

        const resolveSecret = (field) => {
          if (typeof freepbxSettings[field] === 'string') {
            return freepbxSettings[field].length > 0 ? freepbxSettings[field] : null;
          }
          return rawFreePbxSettings[field] || null;
        };
        const resolvedPassword = resolveSecret('password');
        const resolvedMysqlPassword = resolveSecret('mysql_password');
        const resolvedSshPassword = resolveSecret('ssh_password');
        const resolvedSshPrivateKey = resolveSecret('ssh_private_key');
        const resolvedSshPassphrase = resolveSecret('ssh_passphrase');
        const resolvedGraphqlClientSecret = resolveSecret('graphql_client_secret');

        if (merged.enabled) {
          const hasMysqlConfig = merged.mysql_host && merged.mysql_username && resolvedMysqlPassword;
          const hasSshConfig = merged.ssh_host && merged.ssh_username && (resolvedSshPassword || resolvedSshPrivateKey);
          if (!hasMysqlConfig && !hasSshConfig) {
            throw new BadRequestError('MySQL or SSH credentials are required when FreePBX is enabled');
          }
        }

        let integrationDate = rawFreePbxSettings.integration_date;
        const callsSyncNowEnabled = Boolean(merged.calls_sync_enabled);
        const callsSyncWasEnabled = Boolean(rawFreePbxSettings.calls_sync_enabled);
        if (callsSyncNowEnabled && !callsSyncWasEnabled) {
          integrationDate = new Date().toISOString();
          logger.info({ accountId, integrationDate }, 'Resetting integration date for calls sync re-enablement');
        }

        const retentionRunTime = normalizeDailyHHMM(
          merged.retention_run_time ?? merged.retentionRunTime ?? rawFreePbxSettings.retention_run_time ?? '02:00', '02:00'
        );
        const shouldComputeNextRun = retentionEnabled && (
          freepbxSettings.retention_enabled !== undefined ||
          freepbxSettings.retention_days !== undefined ||
          freepbxSettings.retention_run_time !== undefined ||
          !rawFreePbxSettings.retention_next_run_at
        );
        const nextRunAt = shouldComputeNextRun
          ? computeNextRunAtUtcISO({ timezone: 'UTC', hhmm: retentionRunTime, now: new Date() })
          : (rawFreePbxSettings.retention_next_run_at ?? null);

        // --- Voicemail auto-delete (per extension type) ---
        // Absent config = OFF. When enabled, validate run_time and each enabled type's
        // raw days (before the sanitizer clamps) so bad input is rejected, not silently fixed.
        const vmAutoDeleteEnabled = Boolean(merged.voicemail_auto_delete_enabled);
        const vmAutoDeleteRunTimeRaw =
          merged.voicemail_auto_delete_run_time ?? rawFreePbxSettings.voicemail_auto_delete_run_time ?? DEFAULT_VM_AUTO_DELETE_RUN_TIME;
        const vmAutoDeleteTypesSource =
          merged.voicemail_auto_delete_types ?? rawFreePbxSettings.voicemail_auto_delete_types;
        if (vmAutoDeleteEnabled) {
          if (!isValidDailyHHMM(String(vmAutoDeleteRunTimeRaw))) {
            throw new BadRequestError('voicemail_auto_delete_run_time must be in HH:MM (24h) format');
          }
          const rawTypes =
            vmAutoDeleteTypesSource && typeof vmAutoDeleteTypesSource === 'object' && !Array.isArray(vmAutoDeleteTypesSource)
              ? vmAutoDeleteTypesSource
              : {};
          for (const type of VM_AUTO_DELETE_TYPES) {
            const rawEntry = rawTypes[type] && typeof rawTypes[type] === 'object' ? rawTypes[type] : {};
            if (rawEntry.enabled) {
              const d = Number.parseInt(String(rawEntry.days), 10);
              if (!Number.isFinite(d) || d < VM_AUTO_DELETE_MIN_DAYS || d > VM_AUTO_DELETE_MAX_DAYS) {
                throw new BadRequestError(
                  `voicemail auto-delete days for "${type}" must be a number between ${VM_AUTO_DELETE_MIN_DAYS} and ${VM_AUTO_DELETE_MAX_DAYS}`
                );
              }
            }
          }
        }
        const vmAutoDeleteRunTime = normalizeDailyHHMM(vmAutoDeleteRunTimeRaw, DEFAULT_VM_AUTO_DELETE_RUN_TIME);
        const vmAutoDeleteTypes = sanitizeVmAutoDeleteTypes(vmAutoDeleteTypesSource);
        const shouldComputeVmNextRun = vmAutoDeleteEnabled && (
          freepbxSettings.voicemail_auto_delete_enabled !== undefined ||
          freepbxSettings.voicemail_auto_delete_types !== undefined ||
          freepbxSettings.voicemail_auto_delete_run_time !== undefined ||
          !rawFreePbxSettings.voicemail_auto_delete_next_run_at
        );
        const vmAutoDeleteNextRunAt = shouldComputeVmNextRun
          ? computeNextRunAtUtcISO({ timezone: 'UTC', hhmm: vmAutoDeleteRunTime, now: new Date() })
          : (rawFreePbxSettings.voicemail_auto_delete_next_run_at ?? null);

        patch.freepbxSettings = {
          enabled: Boolean(merged.enabled),
          calls_sync_enabled: Boolean(merged.calls_sync_enabled ?? rawFreePbxSettings.calls_sync_enabled ?? false),
          integration_date: integrationDate || null,
          host: merged.host || null,
          port: Number(merged.port) || null,
          username: merged.username || null,
          tls: merged.tls !== false,
          password: resolvedPassword || null,
          call_history_include_inbound: typeof merged.call_history_include_inbound === 'boolean'
            ? merged.call_history_include_inbound : (rawFreePbxSettings.call_history_include_inbound ?? true),
          call_history_include_outbound: typeof merged.call_history_include_outbound === 'boolean'
            ? merged.call_history_include_outbound : (rawFreePbxSettings.call_history_include_outbound ?? true),
          call_history_include_internal: typeof merged.call_history_include_internal === 'boolean'
            ? merged.call_history_include_internal : (rawFreePbxSettings.call_history_include_internal ?? true),
          mysql_host: merged.mysql_host || null,
          mysql_port: Number(merged.mysql_port) || 3306,
          mysql_username: merged.mysql_username || null,
          mysql_password: resolvedMysqlPassword || null,
          mysql_database: merged.mysql_database || 'asteriskcdrdb',
          serverTimezone: merged.serverTimezone || '',
          // pbx_timezone is owned by the SSH auto-detect / setPbxTimezone flow.
          // Always preserve it from storage; never let a generic settings save overwrite or wipe it.
          pbx_timezone: rawFreePbxSettings.pbx_timezone ?? null,
          // cdr_timezone is owned by the SSH auto-detect flow; never overwrite from a generic save.
          cdr_timezone: rawFreePbxSettings.cdr_timezone ?? null,
          syncIntervalMinutes: Number(merged.syncIntervalMinutes) || null,
          ssh_host: merged.ssh_host || null,
          ssh_port: Number(merged.ssh_port) || 22,
          ssh_username: merged.ssh_username || null,
          ssh_password: resolvedSshPassword || null,
          ssh_private_key: resolvedSshPrivateKey || null,
          ssh_passphrase: resolvedSshPassphrase || null,
          ssh_base_path: merged.ssh_base_path || '/var/spool/asterisk/monitor',
          retention_enabled: retentionEnabled,
          retention_days: retentionEnabled ? retentionDays : (rawFreePbxSettings.retention_days ?? 30),
          retention_run_time: retentionEnabled ? retentionRunTime : (rawFreePbxSettings.retention_run_time ?? '02:00'),
          retention_next_run_at: retentionEnabled ? nextRunAt : null,
          retention_last_run_at: rawFreePbxSettings.retention_last_run_at ?? null,
          retention_last_result: rawFreePbxSettings.retention_last_result ?? null,
          voicemail_enabled: voicemailEnabled,
          voicemail_base_path: voicemailBasePath || '/var/spool/asterisk/voicemail',
          voicemail_context: voicemailContext || 'default',
          voicemail_folders: voicemailFolders,
          voicemail_sync_interval_minutes: voicemailEnabled ? voicemailSyncIntervalMinutes : (rawFreePbxSettings.voicemail_sync_interval_minutes ?? 5),
          voicemail_last_sync_at: rawFreePbxSettings.voicemail_last_sync_at ?? null,
          voicemail_next_sync_at: rawFreePbxSettings.voicemail_next_sync_at ?? null,
          voicemail_last_result: rawFreePbxSettings.voicemail_last_result ?? null,
          voicemail_transcription_enabled: voicemailTranscriptionEnabled,
          voicemail_email_enabled: voicemailEmailEnabled,
          voicemail_email_enabled_at: voicemailEmailEnabledAt,
          voicemail_email_extra_user_id: voicemailEmailExtraUserId,
          voicemail_auto_delete_enabled: vmAutoDeleteEnabled,
          voicemail_auto_delete_run_time: vmAutoDeleteRunTime,
          voicemail_auto_delete_types: vmAutoDeleteTypes,
          voicemail_auto_delete_next_run_at: vmAutoDeleteEnabled ? vmAutoDeleteNextRunAt : null,
          voicemail_auto_delete_last_run_at: rawFreePbxSettings.voicemail_auto_delete_last_run_at ?? null,
          voicemail_auto_delete_last_result: rawFreePbxSettings.voicemail_auto_delete_last_result ?? null,
          graphql_client_id: merged.graphql_client_id || rawFreePbxSettings.graphql_client_id || null,
          graphql_client_secret: resolvedGraphqlClientSecret || null,
          graphql_tls: typeof merged.graphql_tls === 'boolean' ? merged.graphql_tls : Boolean(rawFreePbxSettings.graphql_tls),
          graphql_host: merged.graphql_host || rawFreePbxSettings.graphql_host || null,
          graphql_port: merged.graphql_port || rawFreePbxSettings.graphql_port || null,
          // --- Webphone (WebRTC softphone) ---
          webphone_enabled: Boolean(merged.webphone_enabled),
          webphone_extension: (merged.webphone_extension !== undefined
            ? (String(merged.webphone_extension).trim() || null)
            : (rawFreePbxSettings.webphone_extension || null)),
          webphone_sip_domain: cleanOptStr(merged.webphone_sip_domain, rawFreePbxSettings.webphone_sip_domain),
          webphone_ws_host: (merged.webphone_ws_host !== undefined
            ? (String(merged.webphone_ws_host).trim() || null)
            : (rawFreePbxSettings.webphone_ws_host || null)),
          webphone_ws_port: Number(merged.webphone_ws_port) || rawFreePbxSettings.webphone_ws_port || 8089,
          webphone_ws_tls: typeof merged.webphone_ws_tls === 'boolean'
            ? merged.webphone_ws_tls
            : (rawFreePbxSettings.webphone_ws_tls !== false),
          webphone_rtp_start: wpRtpStart !== null ? wpRtpStart : (rawFreePbxSettings.webphone_rtp_start ?? 10000),
          webphone_rtp_end: wpRtpEnd !== null ? wpRtpEnd : (rawFreePbxSettings.webphone_rtp_end ?? 20000),
          webphone_stun_override: cleanOptStr(merged.webphone_stun_override, rawFreePbxSettings.webphone_stun_override),
          // Secret + provisioning status are owned by the provision flow; preserve them here
          // (resolveSecret keeps the stored value when the incoming field is blank/absent).
          webphone_sip_secret: resolveSecret('webphone_sip_secret'),
          webphone_provisioned_at: rawFreePbxSettings.webphone_provisioned_at ?? null,
          webphone_status: rawFreePbxSettings.webphone_status ?? null,
          // Desk-extension pairing is owned by the pair/unpair flow; preserve it here.
          webphone_pair_enabled: rawFreePbxSettings.webphone_pair_enabled ?? false,
          webphone_paired_extension: rawFreePbxSettings.webphone_paired_extension ?? null,
          webphone_paired_at: rawFreePbxSettings.webphone_paired_at ?? null,
          webphone_pair_prev_followme: rawFreePbxSettings.webphone_pair_prev_followme ?? null,
        };

        const sshWasConfigured = Boolean(rawFreePbxSettings.ssh_host);
        const sshNowRemoved = !patch.freepbxSettings.ssh_host;
        if (sshWasConfigured && sshNowRemoved) {
          patch.freepbxSettings.voicemail_enabled = false;
          patch.freepbxSettings.voicemail_next_sync_at = null;
          patch.freepbxSettings.voicemail_email_enabled = false;
          patch.freepbxSettings.voicemail_email_extra_user_id = null;
          patch.freepbxSettings.retention_enabled = false;
          patch.freepbxSettings.retention_next_run_at = null;
          patch.freepbxSettings.voicemail_auto_delete_enabled = false;
          patch.freepbxSettings.voicemail_auto_delete_next_run_at = null;
          patch.freepbxSettings.pbx_timezone = null;

          await dbQuery('DELETE FROM system_health_snapshots WHERE account_id = $1', [accountId]);
          logger.info({ accountId }, 'SSH credentials removed — deleted health snapshot and disabled voicemail/retention');
        }
      }

      // --- OpenAI ---
      if (openaiSettings !== undefined) {
        const baseOpenAI = { enabled: false, whisper_model: 'whisper-1', gpt_model: 'gpt-4o-mini', api_key: rawOpenAISettings.api_key };
        const merged = { ...baseOpenAI, ...openaiSettings };

        let resolvedApiKey = merged.api_key;
        if (openaiSettings.api_key === '') {
          resolvedApiKey = rawOpenAISettings.api_key;
        } else if (openaiSettings.api_key === null || openaiSettings.api_key === undefined) {
          resolvedApiKey = null;
        }

        const resolvePrice = (snakeKey, camelKey) => {
          const raw = merged[snakeKey] ?? merged[camelKey];
          if (raw === undefined) return undefined;
          if (raw === null || (typeof raw === 'string' && raw.trim() === '')) return null;
          const n = typeof raw === 'number' ? raw : Number.parseFloat(String(raw));
          if (!Number.isFinite(n)) return null;
          if (n < 0) throw new BadRequestError(`${snakeKey} must be >= 0`);
          return n;
        };

        const whisperPricePerMinute = resolvePrice('whisper_price_per_minute', 'whisperPricePerMinute');
        const whisperOurPricePerMinute = resolvePrice('whisper_our_price_per_minute', 'whisperOurPricePerMinute');

        const resolveDisplay = (price, snakeKey, camelKey) => {
          if (price === undefined) return undefined;
          const raw = merged[snakeKey] ?? merged[camelKey];
          if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
          return price !== null ? String(price) : null;
        };

        const whisperPriceDisplay = resolveDisplay(whisperPricePerMinute, 'whisper_price_per_minute_display', 'whisperPricePerMinuteDisplay');
        const whisperOurPriceDisplay = resolveDisplay(whisperOurPricePerMinute, 'whisper_our_price_per_minute_display', 'whisperOurPricePerMinuteDisplay');

        patch.openaiSettings = {
          enabled: Boolean(merged.enabled),
          whisper_model: merged.whisper_model || 'whisper-1',
          gpt_model: merged.gpt_model || 'gpt-4o-mini',
          api_key: resolvedApiKey,
          analysis_prompt: merged.analysis_prompt || null,
          ...(whisperPricePerMinute !== undefined ? { whisper_price_per_minute: whisperPricePerMinute } : {}),
          ...(whisperPriceDisplay !== undefined ? { whisper_price_per_minute_display: whisperPriceDisplay } : {}),
          ...(whisperOurPricePerMinute !== undefined ? { whisper_our_price_per_minute: whisperOurPricePerMinute } : {}),
          ...(whisperOurPriceDisplay !== undefined ? { whisper_our_price_per_minute_display: whisperOurPriceDisplay } : {}),
        };
      }

      // --- Billing ---
      if (billingSettings !== undefined) {
        const incoming = billingSettings && typeof billingSettings === 'object' && !Array.isArray(billingSettings) ? billingSettings : {};
        const parseField = (value, field) => {
          if (value === undefined) return undefined;
          if (value === null || (typeof value === 'string' && value.trim() === '')) return null;
          const n = typeof value === 'number' ? value : Number.parseFloat(String(value));
          if (!Number.isFinite(n)) return null;
          if (n < 0) throw new BadRequestError(`${field} must be >= 0`);
          return n;
        };

        const monthly = parseField(
          incoming.base_plan_monthly_charge_usd ?? incoming.basePlanMonthlyChargeUsd ?? undefined,
          'base_plan_monthly_charge_usd'
        );
        const includedHours = parseField(
          incoming.base_plan_included_audio_hours ?? incoming.basePlanIncludedAudioHours ?? undefined,
          'base_plan_included_audio_hours'
        );

        const billingPatch = {};
        if (monthly !== undefined) billingPatch.base_plan_monthly_charge_usd = monthly;
        if (includedHours !== undefined) billingPatch.base_plan_included_audio_hours = includedHours;

        if (Object.keys(billingPatch).length > 0) {
          const currentBilling = current.billingSettings || {};
          await Account.update(accountId, { billingSettings: { ...currentBilling, ...billingPatch } });
        }
      }

      // --- Provision ---
      if (provisionSettings !== undefined) {
        const ps = provisionSettings && typeof provisionSettings === 'object' && !Array.isArray(provisionSettings) ? provisionSettings : {};
        const rawCurrent = current.provisionSettings || {};
        const merged = { ...rawCurrent };

        if (ps.enabled !== undefined) merged.enabled = Boolean(ps.enabled);
        if (ps.sipHost !== undefined) merged.sip_host = String(ps.sipHost || '').trim();
        if (ps.defaultSipPort !== undefined) {
          const port = parseInt(ps.defaultSipPort, 10);
          merged.default_sip_port = (!isNaN(port) && port >= 1 && port <= 65535) ? port : 5060;
        }
        if (ps.defaultTransport !== undefined) {
          merged.default_transport = [0, 1, 2].includes(Number(ps.defaultTransport)) ? Number(ps.defaultTransport) : 0;
        }
        if (ps.defaultLineKeys !== undefined && Array.isArray(ps.defaultLineKeys)) {
          merged.default_line_keys = ps.defaultLineKeys.slice(0, 4).map(Boolean);
        }
        if (ps.defaultWebPassword !== undefined) merged.default_web_password = String(ps.defaultWebPassword || '');
        if (ps.voicemailCode !== undefined) merged.voicemail_code = String(ps.voicemailCode || '*97').trim();
        if (ps.authUsername !== undefined) merged.auth_username = String(ps.authUsername || '');
        if (ps.authPassword !== undefined) merged.auth_password = String(ps.authPassword || '');
        if (ps.firmwareUrl !== undefined) merged.firmware_url = String(ps.firmwareUrl || '').trim();

        patch.provisionSettings = merged;
      }

      // Write all non-billing settings via AccountSettings.upsert
      if (Object.keys(patch).length > 0) {
        await AccountSettings.upsert(accountId, patch);
      }

      // Bulk-flip voicemail_messages rows when the transcription toggle transitions, so the
      // 30s processor either stops transcribing already-queued rows (toggle off) or picks
      // them up on the next tick (toggle on). Already-'completed' rows are left untouched;
      // 'failed' rows are also left alone so admins can see the failure in the UI.
      if (transcriptionTransition) {
        try {
          const flipped = await VoicemailMessage.bulkTransitionTranscriptionStatus(
            accountId,
            transcriptionTransition === 'enabled'
          );
          logger.info(
            { accountId, transcriptionTransition, flipped },
            'Transcription toggle transition applied to voicemail_messages'
          );
        } catch (err) {
          // Non-fatal: the setting has already been persisted. The next sync tick will
          // naturally use the new value for incoming voicemails, so pending rows just
          // stay as-is until a fresh sync run.
          logger.error(
            { accountId, transcriptionTransition, error: err?.message },
            'Failed to bulk-flip voicemail transcription status (non-fatal)'
          );
        }
      }

      // Re-read and return the updated settings
      const updated = await AccountSettings.getByAccountId(accountId);
      res.json({
        success: true,
        data: formatForFrontend(updated),
        message: 'Account settings updated successfully',
      });
    } catch (error) {
      logger.error({ error: error.message, stack: error.stack, userId: req.user?.id }, 'Error updating account settings');
      next(error);
    }
  }
}
