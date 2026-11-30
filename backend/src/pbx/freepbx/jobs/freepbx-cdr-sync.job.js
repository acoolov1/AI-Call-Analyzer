import { FreePbxCdrService } from '../services/freepbx-cdr.service.js';
import { Interaction } from '../../../core/models/Interaction.js';
import { CALL_SOURCE, CALL_STATUS } from '../../../utils/constants.js';
import { CallProcessingService } from '../../../core/services/call-processing.service.js';
import { logger } from '../../../utils/logger.js';
import { config } from '../../../config/env.js';
import { User } from '../../../core/models/User.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { ExtensionDisplayNameService } from '../../../core/services/extension-display-name.service.js';

let schedulerHandle = null;
let lastRuns = {}; // Track last 3 syncs per account
let inFlight = false;

export function getFreePbxCdrSyncStatus() {
  return {
    enabled: true,
    lastRuns: lastRuns,
  };
}

async function resolveSyncTarget({ userId = null, accountId = null } = {}) {
  let resolvedAccountId = accountId || null;
  if (!resolvedAccountId && userId) {
    resolvedAccountId = await User.getAccountIdForUser(userId);
  }

  const resolvedUserId = resolvedAccountId
    ? (await User.getPreferredUserIdByAccountId(resolvedAccountId)) || userId
    : userId;

  if (!resolvedUserId) {
    return null;
  }

  const user = await User.findById(resolvedUserId);
  return {
    accountId: resolvedAccountId || user?.accountId || null,
    userId: resolvedUserId,
    email: user?.email || null,
  };
}

export async function runFreePbxCdrSync({ reason = 'manual', userId, accountId } = {}) {
  if (userId || accountId) {
    const target = await resolveSyncTarget({ userId, accountId });
    if (!target) {
      return { synced: 0, skipped: true, reason: 'missing-target' };
    }
    return await syncAccountCdrRecords(target, reason);
  }

  // Otherwise, sync all users with FreePBX enabled
  if (inFlight) {
    logger.info('FreePBX CDR sync already in progress, skipping');
    return { synced: 0, skipped: true, reason: 'in-progress' };
  }

  inFlight = true;
  let totalSynced = 0;
  const syncResults = [];
  
  try {
    const { getPool } = await import('../../../config/database.js');
    const pool = getPool();
    const result = await pool.query(`
      SELECT
        a.id AS account_id,
        owner.id AS user_id,
        owner.email
      FROM accounts a
      JOIN LATERAL (
        SELECT u.id, u.email
        FROM users u
        WHERE u.account_id = a.id
          AND u.role IN ('account_owner', 'account_admin', 'user')
        ORDER BY
          CASE u.role
            WHEN 'account_owner' THEN 0
            WHEN 'account_admin' THEN 1
            ELSE 2
          END,
          u.updated_at DESC,
          u.created_at ASC
        LIMIT 1
      ) owner ON TRUE
      ORDER BY a.created_at DESC
    `);

    logger.info(`Starting account-scoped FreePBX CDR sync scan for ${result.rows.length} tenant accounts`);

    for (const row of result.rows) {
      const settings = await User.getFreePbxSettingsByAccountId(row.account_id);
      
      if (!FreePbxCdrService.isEnabled(settings)) {
        logger.info(`Skipping account ${row.account_id}: FreePBX not enabled or not configured`);
        continue;
      }
      
      logger.info(`Syncing FreePBX CDR for account owner: ${row.email}`);
      try {
        const syncResult = await syncAccountCdrRecords({
          accountId: row.account_id,
          userId: row.user_id,
          email: row.email,
        }, reason);
        totalSynced += syncResult.synced || 0;
        syncResults.push({
          accountId: row.account_id,
          userId: row.user_id,
          email: row.email,
          ...syncResult
        });
        logger.info(`Completed sync for ${row.email}: ${syncResult.synced} records synced`);
      } catch (error) {
        logger.error(
          { error: error.message, accountId: row.account_id, userId: row.user_id, email: row.email },
          'Failed to sync account CDR records'
        );
        syncResults.push({
          accountId: row.account_id,
          userId: row.user_id,
          email: row.email,
          error: error.message,
          synced: 0
        });
      }
    }

    logger.info(`FreePBX CDR sync completed: ${totalSynced} total records synced across ${syncResults.length} accounts`);
    
    return { 
      synced: totalSynced, 
      reason,
      accounts: syncResults.length,
      results: syncResults
    };
  } catch (error) {
    logger.error({ error: error.message }, 'FreePBX CDR multi-user sync failed');
    throw error;
  } finally {
    inFlight = false;
  }
}

async function syncAccountCdrRecords(target, reason) {
  const { accountId, userId } = target;
  const resolvedAccountId = accountId || await User.getAccountIdForUser(userId);
  const freepbxSettings = resolvedAccountId
    ? await AccountSettings.getFreepbxSettings(resolvedAccountId)
    : null;
  
  const { OpenAIService } = await import('../../../core/services/openai.service.js');
  const openaiSettings = accountId
    ? await OpenAIService.getSettingsForAccount(accountId)
    : await OpenAIService.getSettingsForUser(userId);
  
  // Normalize raw CDR wall-clock values from the CDR timezone into UTC for storage.
  // cdr_timezone is auto-detected over SSH (MySQL clock / Asterisk usegmtime; see
  // freepbx.controller.getCdrTimezone) and is the only source for interpreting calldate. When it is
  // not yet detected we default to UTC (correct for our cloud FreePBX fleet) rather than the OS
  // clock, so times never regress to the system timezone before the SSH probe runs.
  const pbxTimezone = FreePbxCdrService.resolveCdrTimezone(freepbxSettings);
  if (!freepbxSettings.cdr_timezone) {
    logger.warn(
      { accountId, userId },
      'cdr_timezone not detected for account; CDR calldate will be interpreted as UTC until SSH auto-detect runs'
    );
  }

  if (!FreePbxCdrService.isEnabled(freepbxSettings)) {
    return { synced: 0, skipped: true, reason: 'disabled' };
  }

  try {
    // Get the latest CDR-sourced call to determine where to sync from
    const latest = accountId
      ? await Interaction.findLatestByAccountAndSource(accountId, CALL_SOURCE.FREEPBX_CDR)
      : await Interaction.findLatestBySource(userId, CALL_SOURCE.FREEPBX_CDR);
    let since = latest?.externalCreatedAt || latest?.createdAt;

    // Safety lookback: FreePBX CDR can emit multiple legs per uniqueid, and late-arriving
    // "better" legs (ANSWERED/recordingfile) may share the same calldate window. A small
    // lookback ensures we can correct recent calls without a historical backfill.
    const LOOKBACK_MINUTES = 360; // 6 hours
    if (since) {
      const sinceDate = new Date(since);
      if (!Number.isNaN(sinceDate.getTime())) {
        since = new Date(sinceDate.getTime() - LOOKBACK_MINUTES * 60 * 1000).toISOString();
      }
    }

    // integration_date is a hard floor: never sync anything older than it.
    // This is reset each time calls sync is re-enabled to prevent backfilling the gap.
    if (freepbxSettings.integration_date) {
      if (!since || new Date(since) < new Date(freepbxSettings.integration_date)) {
        since = freepbxSettings.integration_date;
        logger.info({ userId, integrationDate: since }, 'Using integration date as sync floor');
      }
    }

    const cdrRecords = await FreePbxCdrService.listCdrRecords({ 
      since, 
      limit: 1000,
      freepbxSettings,
      pbxTimezone 
    });

    const extNameMap = accountId
      ? await ExtensionDisplayNameService.listDisplayNamesByAccount(accountId)
      : new Map();
    const knownExtensionNumbers = new Set(extNameMap.keys());
    
    logger.debug(`📋 Found ${cdrRecords.length} CDR records to process for user ${userId}`);
    logger.debug(`📅 Syncing calls since: ${since || 'beginning of time'}`);
    
    let synced = 0;

    const isInternalExtension = (value) => {
      const s = String(value || '').trim();
      return /^\d{3,4}$/.test(s);
    };

    const parseAnsweredExtensionFromDstChannel = (dstchannel) =>
      ExtensionDisplayNameService.parseAnsweredExtensionFromDstChannel(dstchannel) || null;

    const computeDirection = (rawCdr) => {
      const normalize = (v) => String(v ?? '').trim();

      const answeredExt = parseAnsweredExtensionFromDstChannel(rawCdr?.dstchannel);

      // Prefer cnum (often the internal extension) over src (can be rewritten to trunk)
      const srcCandidate = isInternalExtension(rawCdr?.cnum) ? rawCdr?.cnum : rawCdr?.src;
      const dstCandidate = answeredExt || rawCdr?.dst;

      const src = normalize(srcCandidate);
      const dst = normalize(dstCandidate);
      const did = String(rawCdr?.did || '').trim();
      const dcontext = String(rawCdr?.dcontext || '').trim().toLowerCase();

      const isExtension = (value) => {
        const s = normalize(value);
        if (!s) return false;
        if (knownExtensionNumbers.size > 0) {
          return knownExtensionNumbers.has(s);
        }
        return isInternalExtension(s);
      };

      const srcExt = isExtension(src);
      const dstExt = isExtension(dst);

      // Internal: extension -> extension
      if (srcExt && dstExt) return 'internal';

      // Outbound: internal extension -> external destination
      if (srcExt && !dstExt) return 'outbound';

      // Inbound: external source -> internal extension, OR external source hitting a DID/ring group/queue context
      if (!srcExt) {
        if (dstExt) return 'inbound';
        if (did) return 'inbound'; // main DID calls often land on ring groups where dst = 0
        if (dcontext.startsWith('from-trunk') || dcontext.startsWith('ext-')) return 'inbound';
      }

      return null; // internal↔internal or ambiguous
    };

    for (const cdrRecord of cdrRecords) {
      const disposition = String(cdrRecord.disposition || cdrRecord.rawCdr?.disposition || '').trim();
      const isAnswered = disposition.toUpperCase() === 'ANSWERED';
      const hasRecordingFile = Boolean(String(cdrRecord.recordingfile || '').trim());
      // Only attribute an answering extension to calls that were actually ANSWERED.
      // For unanswered ring-group calls the dstchannel is just the last member that
      // was ringing, which would otherwise be mislabeled as the callee.
      const answeredExtension = isAnswered
        ? parseAnsweredExtensionFromDstChannel(cdrRecord.rawCdr?.dstchannel)
        : '';
      const answeredName = isAnswered && answeredExtension ? extNameMap.get(answeredExtension) || null : null;

      // Check if this CDR record already exists by external_id
        const existingByExternalId = await Interaction.findBySourceAndExternalId(
        CALL_SOURCE.FREEPBX_CDR, 
          cdrRecord.uniqueid,
          accountId || null
      );
      
      if (existingByExternalId) {
        // If we previously ingested a weaker leg (e.g., NO ANSWER) but we now see an
        // ANSWERED leg with a recording, upgrade the call and process it.
        if (isAnswered && hasRecordingFile) {
          const existingLooksUnprocessed =
            !existingByExternalId.transcript ||
            !existingByExternalId.analysis ||
            String(existingByExternalId.analysis || '').includes('Unanswered call') ||
            !String(existingByExternalId.recordingPath || '').trim();

          if (existingLooksUnprocessed) {
            const direction = computeDirection(cdrRecord.rawCdr);
            const updated = await Interaction.update(existingByExternalId.id, null, {
              status: CALL_STATUS.PENDING,
              recordingPath: cdrRecord.recordingfile,
              analysis: null,
              transcript: null,
              sourceMetadata: {
                ...(cdrRecord.rawCdr || {}),
                answered_extension: answeredExtension,
                answered_name: answeredName,
              },
              direction,
            });

            try {
              await CallProcessingService.processRecording(updated.id, {
                source: CALL_SOURCE.FREEPBX_CDR,
                recordingPath: cdrRecord.recordingfile,
                call: updated,
                freepbxSettings,
                openaiSettings,
              });
              synced += 1;
            } catch (processingError) {
              logger.error(
                { error: processingError.message, callId: updated.id, recordingFile: cdrRecord.recordingfile },
                'Failed to process upgraded FreePBX CDR recording'
              );
            }
          }
          logger.debug(`⏭️  Skipping existing call (external_id): ${cdrRecord.uniqueid}`);
          continue;
        }

        // Repair previously-ingested non-answered calls that had "recording_path" set
        // (FreePBX can populate recordingfile even when the call wasn't answered).
        if (!isAnswered) {
          const shouldRepairAnalysis =
            !existingByExternalId.analysis || !String(existingByExternalId.analysis).includes('2. Summary');
          const hasRecordingPath = Boolean(String(existingByExternalId.recordingPath || '').trim());
          const direction = computeDirection(existingByExternalId.sourceMetadata || {});
          // This branch only handles non-answered calls, so do not attribute an
          // answering extension (the dstchannel is just the last member that rang).
          const repairAnsweredExtension = '';
          const repairAnsweredName = null;

          if (shouldRepairAnalysis || hasRecordingPath || existingByExternalId.status !== CALL_STATUS.COMPLETED) {
            const repairedAnalysis = `2. Summary\nUnanswered call`;
            await Interaction.update(existingByExternalId.id, null, {
              status: CALL_STATUS.COMPLETED,
              analysis: repairedAnalysis,
              recordingPath: null,
              sourceMetadata: {
                ...(existingByExternalId.sourceMetadata || {}),
                answered_extension: repairAnsweredExtension,
                answered_name: repairAnsweredName,
              },
              direction,
            });
          }
        }
        logger.debug(`⏭️  Skipping existing call (external_id): ${cdrRecord.uniqueid}`);
        continue;
      }
      
      // Also check by call_sid to be extra safe
      const callSid = accountId
        ? `freepbx-cdr-${accountId}-${cdrRecord.uniqueid}`
        : `freepbx-cdr-${cdrRecord.uniqueid}`;
      const existingByCallSid = await Interaction.findByCallSid(callSid);
      
      if (existingByCallSid) {
        logger.debug(`⏭️  Skipping existing call (call_sid): ${callSid}`);
        continue;
      }
      
      logger.debug(`✨ Creating new call: ${cdrRecord.uniqueid} from ${cdrRecord.callerNumber}`);

      // Prefer the true UTC instant MySQL computed for calldate (UNIX_TIMESTAMP), which interprets
      // it in the exact timezone it was stored in — correct on every PBX regardless of OS/system
      // timezone. Fall back to timezone-based conversion only if the epoch is unavailable.
      let isoCallDate = null;
      const occurredEpoch = Number.parseInt(String(cdrRecord.occurredEpoch ?? '').trim(), 10);
      if (Number.isFinite(occurredEpoch) && occurredEpoch > 0) {
        isoCallDate = new Date(occurredEpoch * 1000).toISOString();
      } else if (cdrRecord.calldate) {
        try {
          const { FreePbxCdrService } = await import('../services/freepbx-cdr.service.js');
          isoCallDate = FreePbxCdrService.localDatetimeToUtc(
            cdrRecord.calldate.toString(),
            pbxTimezone || 'UTC'
          );
          logger.debug(`🕐 Converted ${cdrRecord.calldate} (${pbxTimezone}) -> ${isoCallDate} (UTC)`);
        } catch (e) {
          console.error('Failed to parse CDR calldate:', cdrRecord.calldate, e.message);
          isoCallDate = new Date(cdrRecord.calldate).toISOString();
        }
      }
      
      // Try to create the call record
      let call;
      try {
        const direction = computeDirection(cdrRecord.rawCdr);
        call = await Interaction.create({
          userId: userId,
          callSid: `freepbx-cdr-${cdrRecord.uniqueid}`,
          recordingSid: cdrRecord.uniqueid,
          callerNumber: cdrRecord.callerNumber,
          callerName: cdrRecord.callerName,
          recordingUrl: null,
          // FreePBX can populate recordingfile even for NO ANSWER/BUSY/FAILED calls.
          // We treat non-ANSWERED calls as "no recording" and do not attempt processing.
          recordingPath: isAnswered ? (cdrRecord.recordingfile || null) : null,
          status: isAnswered && cdrRecord.recordingfile ? CALL_STATUS.PENDING : CALL_STATUS.COMPLETED,
          source: CALL_SOURCE.FREEPBX_CDR,
          externalId: cdrRecord.uniqueid,
          externalCreatedAt: isoCallDate,
          sourceMetadata: {
            ...(cdrRecord.rawCdr || {}),
            answered_extension: answeredExtension,
            answered_name: answeredName,
          },
          direction,
          syncedAt: new Date().toISOString(),
          createdAt: isoCallDate,
        });
      } catch (createError) {
        // If duplicate key error, skip this record gracefully
        if (createError.message && createError.message.includes('duplicate key')) {
          logger.debug(`⚠️  Duplicate call detected during insert: ${cdrRecord.uniqueid} (${createError.message})`);
          continue;
        }
        // For other errors, re-throw
        throw createError;
      }

      // Only process recording if one exists
      if (isAnswered && hasRecordingFile) {
        try {
          await CallProcessingService.processRecording(call.id, {
            source: CALL_SOURCE.FREEPBX_CDR,
            recordingPath: cdrRecord.recordingfile,
            call,
            freepbxSettings,
            openaiSettings,
          });
          synced += 1;
        } catch (processingError) {
          logger.error({ 
            error: processingError.message, 
            callId: call.id,
            recordingFile: cdrRecord.recordingfile 
          }, 'Failed to process FreePBX CDR recording');
        }
      } else {
        // No recording (or not answered) - mark as completed without processing
        const analysis = isAnswered
          ? 'No recording available for this call'
          : `2. Summary\nUnanswered call`;

        await Interaction.update(call.id, null, {
          status: CALL_STATUS.COMPLETED,
          analysis,
          recordingPath: isAnswered ? (cdrRecord.recordingfile || null) : null,
        });
        synced += 1;
      }
    }

    const syncResult = {
      at: new Date().toISOString(),
      synced,
      reason,
      accountId,
      userId,
    };
    
    const runKey = accountId || userId;
    if (!lastRuns[runKey]) {
      lastRuns[runKey] = [];
    }
    lastRuns[runKey].unshift(syncResult);
    if (lastRuns[runKey].length > 3) {
      lastRuns[runKey] = lastRuns[runKey].slice(0, 3);
    }

    return { synced, reason, accountId, userId };
  } catch (error) {
    logger.error({ error: error.message, accountId, userId }, 'FreePBX CDR sync failed for account');
    const syncResult = {
      at: new Date().toISOString(),
      error: error.message,
      reason,
      synced: 0,
      accountId,
      userId,
    };
    
    const runKey = accountId || userId;
    if (!lastRuns[runKey]) {
      lastRuns[runKey] = [];
    }
    lastRuns[runKey].unshift(syncResult);
    if (lastRuns[runKey].length > 3) {
      lastRuns[runKey] = lastRuns[runKey].slice(0, 3);
    }
    
    throw error;
  }
}

export function scheduleFreePbxCdrSync() {
  if (schedulerHandle) {
    return;
  }

  const intervalMinutes = config.freepbx.syncIntervalMinutes || 5;
  const intervalMs = intervalMinutes * 60 * 1000;

  schedulerHandle = setInterval(() => {
    runFreePbxCdrSync({ reason: 'scheduled' }).catch((error) => {
      logger.error({ error: error.message }, 'Scheduled FreePBX CDR sync failed');
    });
  }, intervalMs);

  logger.info({ intervalMinutes }, 'Scheduled FreePBX CDR sync job');

  // Trigger an immediate run so we don't wait for the first interval
  runFreePbxCdrSync({ reason: 'scheduled' }).catch((error) => {
    logger.error({ error: error.message }, 'Initial FreePBX CDR sync failed');
  });
}

