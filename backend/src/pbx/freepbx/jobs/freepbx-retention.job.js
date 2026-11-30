import { logger } from '../../../utils/logger.js';
import { query } from '../../../config/database.js';
import { User } from '../../../core/models/User.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { CALL_SOURCE } from '../../../utils/constants.js';
import { DateTime } from 'luxon';
import { computeNextRunAtUtcISO, normalizeDailyHHMM } from '../../../utils/retention-schedule.js';

let schedulerHandle = null;
let tickInFlight = false;
let activeCount = 0;
// Tracks accounts currently running a retention pass (scheduled or manual)
// so the two code paths do not stomp on each other.
const inFlightAccountIds = new Set();

const DEFAULT_MAX_CONCURRENT = 1;

function getMaxConcurrent() {
  const raw = process.env.FREEPBX_RETENTION_MAX_CONCURRENT;
  const n = raw ? Number.parseInt(String(raw), 10) : DEFAULT_MAX_CONCURRENT;
  if (!Number.isFinite(n) || n < 1) return DEFAULT_MAX_CONCURRENT;
  return Math.min(n, 5);
}

// Shared owner-picker used by both the scheduled tick and the manual endpoint
// so the two paths run against the exact same (accountId, userId, timezone) tuple.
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

async function markCallsRecordingDeleted({ accountId, cutoffIso }) {
  // Mark recordings as deleted in our DB so UI can show "Recording auto deleted".
  // We only touch FreePBX CDR calls with an existing recording_path.
  const result = await query(
    `
    UPDATE interactions
    SET recording_path = NULL,
        recording_deleted_at = NOW(),
        recording_deleted_reason = 'retention',
        updated_at = NOW()
    WHERE account_id = $1
      AND source = $2
      AND recording_path IS NOT NULL
      AND COALESCE(external_created_at, created_at) < $3::timestamptz
    `,
    [accountId, CALL_SOURCE.FREEPBX_CDR, cutoffIso]
  );
  return result.rowCount || 0;
}

export async function runFreePbxRetentionTick() {
  if (tickInFlight) return;
  tickInFlight = true;

  try {
    const maxConcurrent = getMaxConcurrent();
    const slots = Math.max(maxConcurrent - activeCount, 0);
    if (!slots) return;

    // Pick only accounts that are ENABLED and DUE, ordered by most overdue
    // first so no account can be starved by newer sign-ups.
    const dueResult = await query(
      `
      SELECT
        a.id AS account_id,
        owner.id AS user_id,
        owner.email,
        owner.timezone,
        COALESCE(
          NULLIF(a.freepbx_settings->>'retention_next_run_at', '')::timestamptz,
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
      WHERE (a.freepbx_settings->>'retention_enabled')::boolean IS TRUE
        AND COALESCE(
              NULLIF(a.freepbx_settings->>'retention_next_run_at', '')::timestamptz,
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
        await runRetentionForAccount({
          accountId: row.account_id,
          userId: row.user_id,
          email: row.email,
          timezone: row.timezone || 'UTC',
        });
      } catch (e) {
        // Errors are recorded per account; just continue.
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
 * Run one retention pass for the given account. Shared by the scheduled tick
 * and the manual "Delete now" endpoint. Always updates
 * retention_last_run_at / retention_last_result / retention_next_run_at.
 *
 * Throws only when preconditions (retention disabled, missing SSH creds) are
 * not met AND `throwOnPrecheckFail` is true — this lets the HTTP endpoint
 * surface a clean 400, while the scheduled path stays best-effort.
 */
export async function runRetentionForAccount({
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

  const retentionEnabled = Boolean(freepbxSettings.retention_enabled);
  if (!retentionEnabled) {
    if (throwOnPrecheckFail) {
      const err = new Error('Recording retention is disabled for this account');
      err.code = 'RETENTION_DISABLED';
      throw err;
    }
    return { ok: false, skipped: 'disabled' };
  }

  const retentionDays = Number.parseInt(String(freepbxSettings.retention_days ?? 30), 10);
  const runTime = normalizeDailyHHMM(freepbxSettings.retention_run_time ?? '02:00', '02:00');

  const hasSshCreds =
    freepbxSettings?.ssh_host &&
    freepbxSettings?.ssh_username &&
    (freepbxSettings?.ssh_password || freepbxSettings?.ssh_private_key);

  if (!hasSshCreds) {
    const nextRunAt = computeNextRunAtUtcISO({ timezone, hhmm: runTime });
    await AccountSettings.mergeFreepbxSettings(accountId, {
      retention_last_run_at: new Date().toISOString(),
      retention_last_result: { ok: false, error: 'SSH credentials missing' },
      retention_next_run_at: nextRunAt,
    });
    if (throwOnPrecheckFail) {
      const err = new Error('SSH credentials missing');
      err.code = 'SSH_MISSING';
      throw err;
    }
    return { ok: false, skipped: 'ssh_missing', retention_next_run_at: nextRunAt };
  }

  const startedAt = new Date();
  logger.info(
    { userId, accountId, email, retentionDays, runTime, timezone },
    'Starting FreePBX retention run'
  );

  try {
    const delResult = await FreePbxSshService.deleteOldRecordingsByDays(
      freepbxSettings,
      retentionDays,
      { timezone }
    );

    let marked = 0;
    if ((delResult?.candidateFiles || 0) > 0) {
      const cutoff = DateTime.now()
        .setZone(timezone)
        .startOf('day')
        .minus({ days: retentionDays - 1 })
        .toUTC()
        .toISO();
      marked = await markCallsRecordingDeleted({ accountId, cutoffIso: cutoff });
    }

    const nextRunAt = computeNextRunAtUtcISO({ timezone, hhmm: runTime, now: startedAt });
    const result = {
      ok: true,
      candidateFiles: delResult.candidateFiles,
      markedCalls: marked,
      retentionDays,
      basePath: delResult.basePath,
      keepFromYmdPath: delResult.keepFromYmdPath,
    };

    await AccountSettings.mergeFreepbxSettings(accountId, {
      retention_last_run_at: startedAt.toISOString(),
      retention_last_result: result,
      retention_next_run_at: nextRunAt,
    });

    logger.info(
      { userId, accountId, email, candidateFiles: delResult.candidateFiles, markedCalls: marked },
      'FreePBX retention run completed'
    );

    return {
      ...result,
      retention_last_run_at: startedAt.toISOString(),
      retention_next_run_at: nextRunAt,
    };
  } catch (error) {
    const nextRunAt = computeNextRunAtUtcISO({ timezone, hhmm: runTime, now: startedAt });
    await AccountSettings.mergeFreepbxSettings(accountId, {
      retention_last_run_at: startedAt.toISOString(),
      retention_last_result: { ok: false, error: error?.message || String(error) },
      retention_next_run_at: nextRunAt,
    });
    logger.error(
      { userId, accountId, email, error: error?.message },
      'FreePBX retention run failed'
    );
    throw error;
  }
}

/**
 * Manual "Delete now" entry point. Enforces the same concurrency gate as the
 * scheduled tick and surfaces precheck failures as thrown errors so the
 * controller can return proper 4xx responses.
 */
export async function runRetentionForAccountNow(accountId) {
  if (!accountId) {
    const err = new Error('Account id is required');
    err.code = 'INVALID_ACCOUNT';
    throw err;
  }

  const maxConcurrent = getMaxConcurrent();
  if (inFlightAccountIds.has(accountId) || activeCount >= maxConcurrent) {
    const err = new Error('A retention run is already in progress');
    err.code = 'RETENTION_BUSY';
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
    return await runRetentionForAccount({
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

export function scheduleFreePbxRetention() {
  if (schedulerHandle) return;

  // Wake up often, but only execute due users; each user is once/day.
  schedulerHandle = setInterval(() => {
    runFreePbxRetentionTick().catch((err) => {
      logger.error({ error: err?.message || String(err) }, 'FreePBX retention tick failed');
    });
  }, 60 * 1000);

  logger.info(
    { maxConcurrent: getMaxConcurrent() },
    'Scheduled FreePBX retention tick (once/day per account)'
  );

  // Trigger an immediate tick so near-term test schedules work.
  runFreePbxRetentionTick().catch((err) => {
    logger.error({ error: err?.message || String(err) }, 'Initial FreePBX retention tick failed');
  });
}
