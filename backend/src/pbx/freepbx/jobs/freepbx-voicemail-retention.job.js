import { logger } from '../../../utils/logger.js';
import { query } from '../../../config/database.js';
import { User } from '../../../core/models/User.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { Extension } from '../../../core/models/Extension.js';
import { VoicemailMessage } from '../../../core/models/VoicemailMessage.js';
import { FreePbxVoicemailService } from '../services/freepbx-voicemail.service.js';
import { DateTime } from 'luxon';
import { computeNextRunAtUtcISO, normalizeDailyHHMM } from '../../../utils/retention-schedule.js';
import {
  VM_AUTO_DELETE_TYPES,
  sanitizeVmAutoDeleteTypes,
  DEFAULT_VM_AUTO_DELETE_RUN_TIME,
} from '../../../utils/voicemail-auto-delete.js';

let schedulerHandle = null;
let tickInFlight = false;
let activeCount = 0;
// Accounts currently running a voicemail auto-delete pass (scheduled or manual),
// so the two code paths do not stomp on each other.
const inFlightAccountIds = new Set();

const DEFAULT_MAX_CONCURRENT = 1;

function getMaxConcurrent() {
  const raw = process.env.FREEPBX_VM_AUTODELETE_MAX_CONCURRENT;
  const n = raw ? Number.parseInt(String(raw), 10) : DEFAULT_MAX_CONCURRENT;
  if (!Number.isFinite(n) || n < 1) return DEFAULT_MAX_CONCURRENT;
  return Math.min(n, 5);
}

// Shared owner-picker used by both the scheduled tick and the manual endpoint so the two
// paths run against the exact same (accountId, userId, timezone) tuple.
async function selectOwnerForAccount(accountId) {
  const result = await query(
    `
    SELECT
      a.id AS account_id,
      owner.id AS user_id,
      owner.email,
      owner.timezone
    FROM accounts a
    JOIN LATERAL (
      SELECT u.id, u.email, u.timezone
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
    WHERE a.id = $1
    LIMIT 1
    `,
    [accountId]
  );
  return result.rows[0] || null;
}

export async function runVoicemailAutoDeleteTick() {
  if (tickInFlight) return;
  tickInFlight = true;

  try {
    const maxConcurrent = getMaxConcurrent();
    const slots = Math.max(maxConcurrent - activeCount, 0);
    if (!slots) return;

    // Only accounts that are ENABLED and DUE, most overdue first. Absent flag = OFF
    // (strict `IS TRUE`), so accounts that never configured auto-delete are never touched.
    const dueResult = await query(
      `
      SELECT
        a.id AS account_id,
        owner.id AS user_id,
        owner.email,
        owner.timezone,
        COALESCE(
          NULLIF(a.freepbx_settings->>'voicemail_auto_delete_next_run_at', '')::timestamptz,
          'epoch'::timestamptz
        ) AS next_run_at
      FROM accounts a
      JOIN LATERAL (
        SELECT u.id, u.email, u.timezone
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
      WHERE (a.freepbx_settings->>'voicemail_auto_delete_enabled')::boolean IS TRUE
        AND COALESCE(
              NULLIF(a.freepbx_settings->>'voicemail_auto_delete_next_run_at', '')::timestamptz,
              'epoch'::timestamptz
            ) <= NOW()
      ORDER BY next_run_at ASC
      LIMIT $1
      `,
      [slots]
    );

    for (const row of dueResult.rows) {
      if (activeCount >= maxConcurrent) break;
      if (inFlightAccountIds.has(row.account_id)) continue;

      activeCount += 1;
      inFlightAccountIds.add(row.account_id);
      try {
        await runVoicemailAutoDeleteForAccount({
          accountId: row.account_id,
          userId: row.user_id,
          email: row.email,
          timezone: row.timezone || 'UTC',
        });
      } catch (e) {
        // Errors are recorded per account; continue with the next account.
      } finally {
        inFlightAccountIds.delete(row.account_id);
        activeCount -= 1;
      }
    }
  } finally {
    tickInFlight = false;
  }
}

/**
 * Run one voicemail auto-delete pass for the given account. Shared by the scheduled tick
 * and the manual "Delete now" endpoint. Always updates
 * voicemail_auto_delete_last_run_at / _last_result / _next_run_at.
 *
 * For every ENABLED extension type, mailboxes of that type are resolved, a per-type cutoff
 * (now − days) is computed in the account timezone, and voicemail messages older than the
 * cutoff are deleted — first their files on the PBX, then the authoritative DB rows. The
 * deletion is DB-driven (received_at + stored paths); greetings are never touched.
 *
 * Throws only when preconditions (feature disabled, missing SSH creds) are not met AND
 * `throwOnPrecheckFail` is true, so the HTTP endpoint can surface a clean 400 while the
 * scheduled path stays best-effort.
 */
export async function runVoicemailAutoDeleteForAccount({
  accountId,
  userId = null,
  email = null,
  timezone = 'UTC',
  throwOnPrecheckFail = false,
} = {}) {
  if (!accountId) {
    const err = new Error('Account id is required');
    err.code = 'INVALID_ACCOUNT';
    throw err;
  }

  const freepbxSettings = (await User.getFreePbxSettingsByAccountId(accountId)) || {};

  const enabled = Boolean(freepbxSettings.voicemail_auto_delete_enabled);
  if (!enabled) {
    if (throwOnPrecheckFail) {
      const err = new Error('Voicemail auto-delete is disabled for this account');
      err.code = 'VM_AUTODELETE_DISABLED';
      throw err;
    }
    return { ok: false, skipped: 'disabled' };
  }

  const runTime = normalizeDailyHHMM(
    freepbxSettings.voicemail_auto_delete_run_time ?? DEFAULT_VM_AUTO_DELETE_RUN_TIME,
    DEFAULT_VM_AUTO_DELETE_RUN_TIME
  );
  const typesConfig = sanitizeVmAutoDeleteTypes(freepbxSettings.voicemail_auto_delete_types);

  const hasSshCreds =
    freepbxSettings?.ssh_host &&
    freepbxSettings?.ssh_username &&
    (freepbxSettings?.ssh_password || freepbxSettings?.ssh_private_key);

  if (!hasSshCreds) {
    const nextRunAt = computeNextRunAtUtcISO({ timezone, hhmm: runTime });
    await AccountSettings.mergeFreepbxSettings(accountId, {
      voicemail_auto_delete_last_run_at: new Date().toISOString(),
      voicemail_auto_delete_last_result: { ok: false, error: 'SSH credentials missing' },
      voicemail_auto_delete_next_run_at: nextRunAt,
    });
    if (throwOnPrecheckFail) {
      const err = new Error('SSH credentials missing');
      err.code = 'SSH_MISSING';
      throw err;
    }
    return { ok: false, skipped: 'ssh_missing', voicemail_auto_delete_next_run_at: nextRunAt };
  }

  const { context: vmContext } = FreePbxVoicemailService.getVoicemailConfig(freepbxSettings);
  const startedAt = new Date();
  logger.info({ userId, accountId, email, runTime, timezone }, 'Starting voicemail auto-delete run');

  try {
    const perType = {};
    let totalDeletedMessages = 0;
    let totalDeletedFiles = 0;

    for (const type of VM_AUTO_DELETE_TYPES) {
      const cfg = typesConfig[type];
      if (!cfg || cfg.enabled !== true) {
        perType[type] = { enabled: false, deletedMessages: 0 };
        continue;
      }

      const days = Number.parseInt(String(cfg.days), 10);
      if (!Number.isFinite(days) || days < 1) {
        perType[type] = { enabled: true, skipped: 'invalid_days', deletedMessages: 0 };
        continue;
      }

      const mailboxes = await Extension.findVoicemailMailboxNumbersByType(accountId, type);
      if (mailboxes.length === 0) {
        perType[type] = { enabled: true, days, mailboxCount: 0, deletedMessages: 0 };
        continue;
      }

      const cutoffIso = DateTime.now()
        .setZone(timezone)
        .startOf('day')
        .minus({ days: days - 1 })
        .toUTC()
        .toISO();

      const rows = await VoicemailMessage.listDeletableOlderThan({
        accountId,
        mailboxes,
        vmContext,
        cutoffIso,
      });

      if (rows.length === 0) {
        perType[type] = { enabled: true, days, mailboxCount: mailboxes.length, deletedMessages: 0 };
        continue;
      }

      const filePaths = [];
      for (const row of rows) {
        const paths = FreePbxVoicemailService.buildVoicemailCandidatePaths({
          metadataPath: row.metadataPath,
          recordingPath: row.recordingPath,
          msgId: row.msgId,
        });
        for (const p of paths) filePaths.push(p);
      }

      const fileResult = await FreePbxVoicemailService.deleteVoicemailFilesOnPbx(freepbxSettings, filePaths);
      const deletedRows = await VoicemailMessage.deleteByIds(accountId, rows.map((r) => r.id));

      totalDeletedMessages += deletedRows;
      totalDeletedFiles += fileResult?.deletedCount || 0;
      perType[type] = {
        enabled: true,
        days,
        mailboxCount: mailboxes.length,
        deletedMessages: deletedRows,
        cutoff: cutoffIso,
      };
    }

    const nextRunAt = computeNextRunAtUtcISO({ timezone, hhmm: runTime, now: startedAt });
    const result = {
      ok: true,
      deletedMessages: totalDeletedMessages,
      deletedFiles: totalDeletedFiles,
      perType,
    };

    await AccountSettings.mergeFreepbxSettings(accountId, {
      voicemail_auto_delete_last_run_at: startedAt.toISOString(),
      voicemail_auto_delete_last_result: result,
      voicemail_auto_delete_next_run_at: nextRunAt,
    });

    logger.info(
      { userId, accountId, email, deletedMessages: totalDeletedMessages, deletedFiles: totalDeletedFiles },
      'Voicemail auto-delete run completed'
    );

    return {
      ...result,
      voicemail_auto_delete_last_run_at: startedAt.toISOString(),
      voicemail_auto_delete_next_run_at: nextRunAt,
    };
  } catch (error) {
    const nextRunAt = computeNextRunAtUtcISO({ timezone, hhmm: runTime, now: startedAt });
    await AccountSettings.mergeFreepbxSettings(accountId, {
      voicemail_auto_delete_last_run_at: startedAt.toISOString(),
      voicemail_auto_delete_last_result: { ok: false, error: error?.message || String(error) },
      voicemail_auto_delete_next_run_at: nextRunAt,
    });
    logger.error({ userId, accountId, email, error: error?.message }, 'Voicemail auto-delete run failed');
    throw error;
  }
}

/**
 * Manual "Delete now" entry point. Enforces the same concurrency gate as the scheduled
 * tick and surfaces precheck failures as thrown errors so the controller can return
 * proper 4xx responses.
 */
export async function runVoicemailAutoDeleteForAccountNow(accountId) {
  if (!accountId) {
    const err = new Error('Account id is required');
    err.code = 'INVALID_ACCOUNT';
    throw err;
  }

  const maxConcurrent = getMaxConcurrent();
  if (inFlightAccountIds.has(accountId) || activeCount >= maxConcurrent) {
    const err = new Error('A voicemail auto-delete run is already in progress');
    err.code = 'VM_AUTODELETE_BUSY';
    throw err;
  }

  const owner = await selectOwnerForAccount(accountId);
  if (!owner) {
    const err = new Error('No owner user found for account');
    err.code = 'OWNER_NOT_FOUND';
    throw err;
  }

  activeCount += 1;
  inFlightAccountIds.add(accountId);
  try {
    return await runVoicemailAutoDeleteForAccount({
      accountId,
      userId: owner.user_id,
      email: owner.email,
      timezone: owner.timezone || 'UTC',
      throwOnPrecheckFail: true,
    });
  } finally {
    inFlightAccountIds.delete(accountId);
    activeCount -= 1;
  }
}

export function scheduleFreePbxVoicemailAutoDelete() {
  if (schedulerHandle) return;

  // Wake up often, but only execute due accounts; each account runs once/day.
  schedulerHandle = setInterval(() => {
    runVoicemailAutoDeleteTick().catch((err) => {
      logger.error({ error: err?.message || String(err) }, 'Voicemail auto-delete tick failed');
    });
  }, 60 * 1000);

  logger.info(
    { maxConcurrent: getMaxConcurrent() },
    'Scheduled voicemail auto-delete tick (once/day per account)'
  );

  // Trigger an immediate tick so near-term test schedules work.
  runVoicemailAutoDeleteTick().catch((err) => {
    logger.error({ error: err?.message || String(err) }, 'Initial voicemail auto-delete tick failed');
  });
}
