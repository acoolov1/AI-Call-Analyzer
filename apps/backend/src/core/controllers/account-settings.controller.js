import { AccountSettings } from '../models/AccountSettings.js';
import { Account } from '../models/Account.js';
import { logger } from '../../utils/logger.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { resolveTargetAccountId } from '../../utils/account-scope.js';
import { hasPermission, requirePermission } from '../../utils/require-permission.js';

function sanitizeNonNegativeNumberOrNull(v) {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v));
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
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
    openaiSettings: sanitizeOpenaiForFrontend(acctSettings.openaiSettings),
    billingSettings: sanitizeBillingForFrontend(acctSettings.billingSettings),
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

      const canViewOpenai = await hasPermission(req, 'openai_integration.view');
      const canViewBilling = await hasPermission(req, 'billing.view');
      const canViewProvision = await hasPermission(req, 'yealink_provision.view');

      if (!canViewOpenai && !canViewBilling && !canViewProvision) {
        throw new ForbiddenError('You do not have permission to view account settings');
      }

      res.json({
        success: true,
        data: {
          accountId: acctSettings.accountId,
          accountName: acctSettings.accountName || '',
          openaiSettings: canViewOpenai ? sanitizeOpenaiForFrontend(acctSettings.openaiSettings) : {},
          billingSettings: canViewBilling ? sanitizeBillingForFrontend(acctSettings.billingSettings) : {},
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

      const { openaiSettings, billingSettings, provisionSettings } = req.body;
      const requestedSections = [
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

      const rawOpenAISettings = current.openaiSettings || {};
      const patch = {};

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
