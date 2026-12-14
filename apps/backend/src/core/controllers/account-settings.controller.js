import { AccountSettings } from '../models/AccountSettings.js';
import { Account } from '../models/Account.js';
import { logger } from '../../utils/logger.ts';
import { BadRequestError, NotFoundError } from '../../utils/errors.ts';
import { resolveTargetAccountId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';

function sanitizeNonNegativeNumberOrNull(v) {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v));
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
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

function formatForFrontend(acctSettings) {
  return {
    accountId: acctSettings.accountId,
    accountName: acctSettings.accountName || '',
    billingSettings: sanitizeBillingForFrontend(acctSettings.billingSettings),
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

      await requirePermission(req, 'billing.view');
      res.json({ success: true, data: formatForFrontend(acctSettings) });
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

      const { billingSettings } = req.body;
      if (billingSettings === undefined) {
        throw new BadRequestError('No account settings changes were provided');
      }

      const current = await AccountSettings.getByAccountId(accountId);
      if (!current) {
        throw new NotFoundError('Account');
      }
      await requirePermission(req, 'billing.edit');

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
