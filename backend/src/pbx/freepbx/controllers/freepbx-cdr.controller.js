import { FreePbxCdrService } from '../services/freepbx-cdr.service.js';
import { runFreePbxCdrSync, getFreePbxCdrSyncStatus } from '../jobs/freepbx-cdr-sync.job.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { ExtensionDisplayNameService } from '../../../core/services/extension-display-name.service.js';
import { logger } from '../../../utils/logger.js';
import { Interaction } from '../../../core/models/Interaction.js';
import { Extension } from '../../../core/models/Extension.js';
import { CALL_SOURCE } from '../../../utils/constants.js';
import { BadRequestError } from '../../../utils/errors.js';
import { resolveTargetAccountId, resolveTargetUserId } from '../../../utils/account-scope.js';
import { hasPermission, requirePermission } from '../../../utils/require-permission.js';

// Roles that see every call in the account. Regular `user` is scoped to their own
// attached extensions only.
const ACCOUNT_WIDE_CALL_HISTORY_ROLES = new Set([
  'super_admin',
  'admin',
  'account_owner',
  'account_admin',
]);

/**
 * Decide the call-history scope for the requesting viewer:
 *  - Account-wide roles (admins/owners/super_admin) see every call in the account.
 *  - A regular `user` is restricted to calls on their own attached extensions in this
 *    account. If no extension is attached, there is nothing to show.
 * Returns { accountWide: boolean, extensionNumbers: string[] | null }.
 */
async function resolveCallHistoryExtensionScope(req, accountId) {
  const role = req.user?.role;
  if (ACCOUNT_WIDE_CALL_HISTORY_ROLES.has(role)) {
    return { accountWide: true, extensionNumbers: null };
  }
  const extensionNumbers = await Extension.findExtensionNumbersForUser(req.user?.id || null, accountId);
  return { accountWide: false, extensionNumbers };
}

async function applyCurrentExtensionDisplayNames(calls, accountId) {
  if (!accountId) return calls;

  const displayNameByExtension = await ExtensionDisplayNameService.listDisplayNamesByAccount(accountId);
  return (Array.isArray(calls) ? calls : []).map((call) => ({
    ...call,
    sourceMetadata: ExtensionDisplayNameService.applyCallHistoryDisplayName(call?.sourceMetadata, displayNameByExtension),
  }));
}

export class FreePbxCdrController {
  static async testConnection(req, res, next) {
    try {
      const userId = await resolveTargetUserId(req);
      const accountId = await resolveTargetAccountId(req);
      const freepbxSettings = await AccountSettings.getFreepbxSettings(accountId);

      if (!FreePbxCdrService.isEnabled(freepbxSettings)) {
        return res.status(400).json({
          error: 'FreePBX CDR integration is not configured. Please provide MySQL credentials.',
        });
      }

      const result = await FreePbxCdrService.testConnection(freepbxSettings);
      
      logger.info({ userId, result }, 'FreePBX CDR connection test successful');
      
      res.json({
        success: true,
        message: 'Successfully connected to FreePBX CDR database',
        ...result,
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'FreePBX CDR connection test failed');
      next(error);
    }
  }

  static async syncNow(req, res, next) {
    try {
      const userId = await resolveTargetUserId(req);
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!FreePbxCdrService.isEnabled(settings)) {
        return res.status(400).json({
          success: false,
          message: 'Calls sync is disabled. Enable "Calls sync with AI analysis" in FreePBX Integration settings.',
        });
      }

      logger.info({ userId, accountId, user: req.user?.email }, 'Manual FreePBX CDR sync triggered');

      runFreePbxCdrSync({ reason: 'manual', userId, accountId }).catch((error) => {
        logger.error({ error: error.message, userId, accountId }, 'FreePBX CDR sync failed');
      });

      res.json({
        success: true,
        message: 'FreePBX CDR sync started',
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to start FreePBX CDR sync');
      next(error);
    }
  }

  static async getStatus(req, res, next) {
    try {
      const userId = await resolveTargetUserId(req);
      const accountId = await resolveTargetAccountId(req);
      const freepbxSettings = await AccountSettings.getFreepbxSettings(accountId);
      const syncStatus = getFreePbxCdrSyncStatus();

      const userLastRuns = syncStatus.lastRuns[accountId || userId] || [];

      res.json({
        freepbxCdrSettings: {
          enabled: FreePbxCdrService.isEnabled(freepbxSettings),
          mysqlHost: freepbxSettings?.mysql_host || freepbxSettings?.host || null,
          mysqlDatabase: freepbxSettings?.mysql_database || 'asteriskcdrdb',
        },
        lastRun: userLastRuns[0] || null,
        lastRuns: userLastRuns,
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to get FreePBX CDR status');
      next(error);
    }
  }

  static async getCdrCalls(req, res, next) {
    try {
      const userId = await resolveTargetUserId(req);
      const accountId = await resolveTargetAccountId(req);
      const page = parseInt(req.query.page) || 1;
      const limit = Math.min(parseInt(req.query.limit) || 50, 100); // Max 100 per page
      const { startDate, endDate, direction, booking, sentiment, notAnswered, search } = req.query;

      const parseDate = (value, fieldName) => {
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestError(`Invalid ${fieldName} parameter`);
        }
        return parsed;
      };

      const range = {
        startDate: startDate ? parseDate(startDate, 'startDate') : undefined,
        endDate: endDate ? parseDate(endDate, 'endDate') : undefined,
      };

      if (range.startDate && range.endDate && range.startDate > range.endDate) {
        throw new BadRequestError('startDate must be before endDate');
      }

      const allowedDirections = new Set(['inbound', 'outbound']);
      const allowedBooking = new Set(['Booked', 'Not Booked', 'Rescheduled', 'Canceled', 'unknown']);
      const allowedSentiment = new Set(['positive', 'neutral', 'negative', 'unknown']);

      const normalizedDirection =
        direction && allowedDirections.has(String(direction).toLowerCase()) ? String(direction).toLowerCase() : undefined;
      const normalizedBooking =
        booking && allowedBooking.has(String(booking)) ? String(booking) : undefined;
      const normalizedSentiment =
        sentiment && allowedSentiment.has(String(sentiment).toLowerCase()) ? String(sentiment).toLowerCase() : undefined;
      const normalizedNotAnswered =
        String(notAnswered || '').toLowerCase() === 'true' || String(notAnswered || '') === '1';
      const normalizedSearch = String(search || '').trim() || undefined;
      if (normalizedSearch && normalizedSearch.length > 120) {
        throw new BadRequestError('Search query is too long');
      }

      if (direction && !normalizedDirection) {
        throw new BadRequestError('Invalid direction parameter');
      }
      if (booking && !normalizedBooking) {
        throw new BadRequestError('Invalid booking parameter');
      }
      if (sentiment && !normalizedSentiment) {
        throw new BadRequestError('Invalid sentiment parameter');
      }

      const freepbxSettings = await AccountSettings.getFreepbxSettings(accountId);
      const includeInbound = freepbxSettings?.call_history_include_inbound !== false;
      const includeOutbound = freepbxSettings?.call_history_include_outbound !== false;
      const includeInternal = freepbxSettings?.call_history_include_internal !== false;

      // Fetch calls from database that have source = 'freepbx-cdr' with filters
      const calls = accountId
        ? await Interaction.findCdrCallsByAccountIdWithFilters(accountId, {
          limit,
          offset: (page - 1) * limit,
          startDate: range.startDate ? range.startDate.toISOString() : undefined,
          endDate: range.endDate ? range.endDate.toISOString() : undefined,
          direction: normalizedDirection,
          includeInbound,
          includeOutbound,
          includeInternal,
          booking: normalizedBooking,
          sentiment: normalizedSentiment,
          notAnswered: normalizedNotAnswered,
          search: normalizedSearch,
        })
        : await Interaction.findCdrCallsByUserIdWithFilters(userId, {
        limit,
        offset: (page - 1) * limit,
        startDate: range.startDate ? range.startDate.toISOString() : undefined,
        endDate: range.endDate ? range.endDate.toISOString() : undefined,
        direction: normalizedDirection,
        includeInbound,
        includeOutbound,
        includeInternal,
        booking: normalizedBooking,
        sentiment: normalizedSentiment,
        notAnswered: normalizedNotAnswered,
        search: normalizedSearch,
      });

      // Defense-in-depth: ensure any displayed transcript/analysis is redacted even if older
      // records were stored before redaction logic existed or if a pipeline skipped it.
      const { PciRedactionService } = await import('../../../core/services/pci-redaction.service.js');
      const redactedCalls = calls.map((c) => ({
        ...c,
        transcript: PciRedactionService.sanitizeTranscriptText(c.transcript || ''),
        analysis: PciRedactionService.sanitizeTranscriptText(c.analysis || ''),
      }));
      const displayNamedCalls = await applyCurrentExtensionDisplayNames(redactedCalls, accountId);

      // Get total count for pagination
      const total = accountId
        ? await Interaction.countCdrCallsByAccountIdWithFilters(accountId, {
          startDate: range.startDate ? range.startDate.toISOString() : undefined,
          endDate: range.endDate ? range.endDate.toISOString() : undefined,
          direction: normalizedDirection,
          includeInbound,
          includeOutbound,
          includeInternal,
          booking: normalizedBooking,
          sentiment: normalizedSentiment,
          notAnswered: normalizedNotAnswered,
          search: normalizedSearch,
        })
        : await Interaction.countCdrCallsByUserIdWithFilters(userId, {
        startDate: range.startDate ? range.startDate.toISOString() : undefined,
        endDate: range.endDate ? range.endDate.toISOString() : undefined,
        direction: normalizedDirection,
        includeInbound,
        includeOutbound,
        includeInternal,
        booking: normalizedBooking,
        sentiment: normalizedSentiment,
        notAnswered: normalizedNotAnswered,
        search: normalizedSearch,
      });

      res.json({
        calls: displayNamedCalls,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to get CDR calls');
      next(error);
    }
  }

  static async getCdrCallIds(req, res, next) {
    try {
      const userId = await resolveTargetUserId(req);
      const accountId = await resolveTargetAccountId(req);
      const { startDate, endDate, direction, booking, sentiment, notAnswered, search } = req.query;

      const parseDate = (value, fieldName) => {
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestError(`Invalid ${fieldName} parameter`);
        }
        return parsed;
      };

      const range = {
        startDate: startDate ? parseDate(startDate, 'startDate') : undefined,
        endDate: endDate ? parseDate(endDate, 'endDate') : undefined,
      };

      if (range.startDate && range.endDate && range.startDate > range.endDate) {
        throw new BadRequestError('startDate must be before endDate');
      }

      const allowedDirections = new Set(['inbound', 'outbound']);
      const allowedBooking = new Set(['Booked', 'Not Booked', 'Rescheduled', 'Canceled', 'unknown']);
      const allowedSentiment = new Set(['positive', 'neutral', 'negative', 'unknown']);

      const normalizedDirection =
        direction && allowedDirections.has(String(direction).toLowerCase()) ? String(direction).toLowerCase() : undefined;
      const normalizedBooking =
        booking && allowedBooking.has(String(booking)) ? String(booking) : undefined;
      const normalizedSentiment =
        sentiment && allowedSentiment.has(String(sentiment).toLowerCase()) ? String(sentiment).toLowerCase() : undefined;
      const normalizedNotAnswered =
        String(notAnswered || '').toLowerCase() === 'true' || String(notAnswered || '') === '1';
      const normalizedSearch = String(search || '').trim() || undefined;
      if (normalizedSearch && normalizedSearch.length > 120) {
        throw new BadRequestError('Search query is too long');
      }

      if (direction && !normalizedDirection) {
        throw new BadRequestError('Invalid direction parameter');
      }
      if (booking && !normalizedBooking) {
        throw new BadRequestError('Invalid booking parameter');
      }
      if (sentiment && !normalizedSentiment) {
        throw new BadRequestError('Invalid sentiment parameter');
      }

      const freepbxSettings = await AccountSettings.getFreepbxSettings(accountId);
      const includeInbound = freepbxSettings?.call_history_include_inbound !== false;
      const includeOutbound = freepbxSettings?.call_history_include_outbound !== false;
      const includeInternal = freepbxSettings?.call_history_include_internal !== false;

      // Fetch only IDs - filtered to match what the table shows across all pages
      const callIds = await Interaction.findCdrCallIdsByUserIdWithFilters(userId, {
        startDate: range.startDate ? range.startDate.toISOString() : undefined,
        endDate: range.endDate ? range.endDate.toISOString() : undefined,
        direction: normalizedDirection,
        includeInbound,
        includeOutbound,
        includeInternal,
        booking: normalizedBooking,
        sentiment: normalizedSentiment,
        notAnswered: normalizedNotAnswered,
        search: normalizedSearch,
      });

      res.json({
        callIds,
        total: callIds.length,
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to get CDR call IDs');
      next(error);
    }
  }

  static async getPbxCallHistory(req, res, next) {
    try {
      await requirePermission(req, 'call_history.view');
      const canViewRecordings = await hasPermission(req, 'call_history.recordings');

      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const {
        startDate,
        endDate,
        timeZone = 'UTC',
        page = '1',
        limit = '20',
        source = '',
        destination = '',
        disposition = '',
      } = req.query;

      if (!FreePbxCdrService.hasSshMysqlAccess(settings)) {
        return res.status(400).json({
          success: false,
          error: 'FreePBX SSH and MySQL credentials are required for live PBX call history.',
        });
      }

      const safePage = parseInt(String(page), 10) || 1;
      const safeLimit = parseInt(String(limit), 10) || 20;

      // Scope: a regular user only sees calls on their own attached extensions; with no
      // extension attached they see nothing. Admins/owners see the whole account.
      const { accountWide, extensionNumbers } = await resolveCallHistoryExtensionScope(req, accountId);
      if (!accountWide && (!Array.isArray(extensionNumbers) || extensionNumbers.length === 0)) {
        return res.json({
          data: {
            calls: [],
            pagination: { page: safePage, limit: safeLimit, total: 0, totalPages: 0 },
            // Tells the UI this is "no extension assigned" (not an empty filter result),
            // so it can show a clear, self-explanatory message.
            scope: { hasExtension: false },
          },
        });
      }

      const data = await FreePbxCdrService.listPbxCallHistory({
        startDate: String(startDate || ''),
        endDate: String(endDate || ''),
        timeZone: String(timeZone || 'UTC'),
        page: safePage,
        limit: safeLimit,
        source: String(source || ''),
        destination: String(destination || ''),
        disposition: String(disposition || ''),
        freepbxSettings: settings,
        extensionNumbers: accountWide ? null : extensionNumbers,
      });

      const sanitizedCalls = canViewRecordings
        ? data.calls
        : data.calls.map((call) => ({
            ...call,
            recordingfile: '',
            hasRecording: false,
          }));

      res.json({
        data: {
          ...data,
          calls: sanitizedCalls,
          scope: { hasExtension: true },
        },
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to get live PBX call history');
      if (String(error?.message || '').includes('required') || String(error?.message || '').includes('Invalid')) {
        return res.status(400).json({ success: false, error: error.message });
      }
      next(error);
    }
  }

  static async getPbxCallRecording(req, res, next) {
    try {
      await requirePermission(req, 'call_history.recordings');

      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const file = req.query.file;

      if (!file) {
        return res.status(400).json({ success: false, error: 'file parameter is required.' });
      }

      const buffer = await FreePbxCdrService.downloadRecording(String(file), settings);
      const ext = String(file).toLowerCase();
      let contentType = 'audio/wav';
      if (ext.endsWith('.mp3')) contentType = 'audio/mpeg';
      else if (ext.endsWith('.gsm')) contentType = 'audio/x-gsm';
      else if (ext.endsWith('.ogg')) contentType = 'audio/ogg';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', buffer.length);
      res.setHeader('Content-Disposition', `inline; filename="${String(file).split('/').pop()}"`);
      res.send(buffer);
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to stream live PBX recording');
      next(error);
    }
  }
}

