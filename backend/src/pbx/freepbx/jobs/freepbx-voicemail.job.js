import { logger } from '../../../utils/logger.js';
import { query } from '../../../config/database.js';
import { User } from '../../../core/models/User.js';
import { Extension } from '../../../core/models/Extension.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { VoicemailMessage, VOICEMAIL_STATUS } from '../../../core/models/VoicemailMessage.js';
import { FreePbxVoicemailService } from '../services/freepbx-voicemail.service.js';
import { VoicemailProcessingService } from '../../../core/services/voicemail-processing.service.js';

let syncHandle = null;
let processingHandle = null;
let syncTickInFlight = false;
let processingTickInFlight = false;

const DEFAULT_MAX_CONCURRENT = 2;
const MAX_QUEUE_WAIT_MS = 30 * 1000;
let activeSync = 0;
let activeProcessing = 0;
const activeUserSyncIds = new Set();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getMaxConcurrent() {
  const raw = process.env.FREEPBX_VOICEMAIL_MAX_CONCURRENT;
  const n = raw ? Number.parseInt(String(raw), 10) : DEFAULT_MAX_CONCURRENT;
  if (!Number.isFinite(n) || n < 1) return DEFAULT_MAX_CONCURRENT;
  return Math.min(n, 3);
}

function computeNextSyncAt({ intervalMinutes }) {
  const mins = Number.parseInt(String(intervalMinutes || 5), 10);
  const clamped = Number.isFinite(mins) && mins >= 1 && mins <= 1440 ? mins : 5;
  return new Date(Date.now() + clamped * 60 * 1000).toISOString();
}

async function doSyncForAccount(row, { reason = 'scheduled', mailboxes = null } = {}) {
  const userId = row.user_id || null;
  const accountId = row.account_id || null;
  const email = row.email;
  const timezone = row.timezone || 'UTC';
  const settings = row.freepbx_settings || {};
  const syncKey = accountId;

  // When `mailboxes` is an array this is a SCOPED (per-user) sync: only those mailboxes
  // are read and reconciled, the expensive full-tree listMailboxes() crawl is skipped,
  // and account-level scheduling markers (voicemail_next_sync_at / voicemail_last_sync_at)
  // are left untouched so a single user's page load never delays or starves the
  // account-wide scheduled sync.
  const scoped = Array.isArray(mailboxes);
  const targetMailboxes = scoped
    ? mailboxes.map((m) => String(m).trim()).filter(Boolean)
    : null;

  if (activeUserSyncIds.has(syncKey)) {
    logger.info({ userId, accountId, email, reason }, 'Skipping voicemail sync (already in progress for account)');
    return { skipped: true, reason: 'in-progress' };
  }
  activeUserSyncIds.add(syncKey);

  const intervalMinutes = settings.voicemail_sync_interval_minutes ?? 5;
  // When transcription is disabled for the account, newly-discovered rows are inserted
  // as 'transcription_disabled' so the processing tick (which only picks 'pending') never
  // calls Whisper for them. Default true preserves today's behavior for accounts that
  // have never had this field set.
  const transcriptionEnabled = settings.voicemail_transcription_enabled !== false;
  const startedAt = new Date();
  logger.info({ userId, email, reason, transcriptionEnabled }, 'Starting FreePBX voicemail sync');

  try {
    // Mark in-progress for UI visibility
    await AccountSettings.mergeFreepbxSettings(accountId, {
      voicemail_sync_in_progress: true,
      voicemail_sync_started_at: startedAt.toISOString(),
    }).catch(() => {});

    const mailboxList = scoped
      ? targetMailboxes.map((mb) => ({ mailbox: mb }))
      : await FreePbxVoicemailService.listMailboxes(settings);
    let upserted = 0;
    const extensions = await Extension.findByAccount(accountId);
    const extensionByNumber = new Map(
      extensions
        .map((extension) => [String(extension?.extNumber || '').trim(), extension])
        .filter(([extNumber]) => Boolean(extNumber))
    );

    const { context: vmContext, folders } = FreePbxVoicemailService.getVoicemailConfig(settings);

    const buildPbxIdentity = (msg) => {
      // Best-effort stable identity: mailbox+origtime+duration+callerId (folder/msgId can change).
      const ot = msg?.receivedAt ? new Date(msg.receivedAt).getTime() : 0;
      const secs = Number(msg?.durationSeconds || 0) || 0;
      const cid = String(msg?.callerId || '').trim();
      return `${String(msg?.mailbox || '')}|${ot}|${secs}|${cid}`;
    };

    for (const mb of mailboxList) {
      const messages = await FreePbxVoicemailService.listMessagesForMailbox(settings, { mailbox: mb.mailbox });
      for (const msg of messages) {
        const matchedExtension = extensionByNumber.get(String(msg?.mailbox || '').trim()) || null;
        await VoicemailMessage.upsertDiscovery({
          userId: matchedExtension?.assignedUser?.userId || userId,
          accountId,
          siteId: matchedExtension?.siteId || null,
          extensionId: matchedExtension?.id || null,
          mailbox: msg.mailbox,
          vmContext: msg.vmContext,
          folder: msg.folder,
          msgId: msg.msgId,
          receivedAt: msg.receivedAt,
          callerId: msg.callerId,
          durationSeconds: msg.durationSeconds,
          recordingPath: msg.recordingPath,
          metadataPath: msg.metadataPath,
          pbxIdentity: buildPbxIdentity(msg),
          transcriptionEnabled,
        });
        upserted += 1;
      }
    }

    // Reconcile deletions: anything not seen in this sync run is gone on PBX -> hard-delete DB row.
    // Uses last_seen_at, which is updated only by discovery upserts. A scoped (per-user) sync
    // restricts the reconcile to only the mailboxes it actually scanned, so it can never
    // delete other users' voicemails just because this run didn't look at them.
    const folderList = Array.isArray(folders) ? folders.map(String) : ['INBOX', 'Old'];
    let deleted = 0;
    if (scoped) {
      if (targetMailboxes.length) {
        const deletedRes = await query(
          `
          DELETE FROM voicemail_messages
          WHERE account_id = $1
            AND vm_context = $2
            AND folder = ANY($3::text[])
            AND mailbox = ANY($4::text[])
            AND (last_seen_at IS NULL OR last_seen_at < $5::timestamptz)
          `,
          [accountId, String(vmContext), folderList, targetMailboxes, startedAt.toISOString()]
        );
        deleted = deletedRes?.rowCount || 0;
      }
    } else {
      const deletedRes = await query(
        `
        DELETE FROM voicemail_messages
        WHERE account_id = $1
          AND vm_context = $2
          AND folder = ANY($3::text[])
          AND (last_seen_at IS NULL OR last_seen_at < $4::timestamptz)
        `,
        [accountId, String(vmContext), folderList, startedAt.toISOString()]
      );
      deleted = deletedRes?.rowCount || 0;
    }

    const resultPayload = {
      ok: true,
      upserted,
      mailboxCount: mailboxList.length,
      deleted,
      timezone,
      reason,
      scoped,
      ...(scoped ? { mailboxes: targetMailboxes } : {}),
    };

    if (scoped) {
      // Scoped per-user sync: only clear the in-progress flag and record the result.
      // Deliberately do NOT advance voicemail_next_sync_at / voicemail_last_sync_at —
      // those drive the account-wide scheduled sync and must not move for one user.
      await AccountSettings.mergeFreepbxSettings(accountId, {
        voicemail_last_result: resultPayload,
        voicemail_sync_in_progress: false,
        voicemail_sync_started_at: null,
      });
    } else {
      const nextSyncAt = computeNextSyncAt({ intervalMinutes });
      await AccountSettings.mergeFreepbxSettings(accountId, {
        voicemail_last_sync_at: startedAt.toISOString(),
        voicemail_next_sync_at: nextSyncAt,
        voicemail_last_result: resultPayload,
        voicemail_sync_in_progress: false,
        voicemail_sync_started_at: null,
      });
    }

    logger.info({ userId, email, upserted, mailboxCount: mailboxList.length, scoped }, 'FreePBX voicemail sync completed');
    return { ok: true, upserted, mailboxCount: mailboxList.length, scoped };
  } catch (error) {
    const errorPayload = {
      voicemail_last_result: { ok: false, error: error?.message || String(error), reason, scoped },
      voicemail_sync_in_progress: false,
      voicemail_sync_started_at: null,
    };
    if (!scoped) {
      errorPayload.voicemail_last_sync_at = startedAt.toISOString();
      errorPayload.voicemail_next_sync_at = computeNextSyncAt({ intervalMinutes });
    }
    await AccountSettings.mergeFreepbxSettings(accountId, errorPayload).catch(() => {});
    logger.error({ userId, accountId, email, scoped, error: error?.message }, 'FreePBX voicemail sync failed');
    return { ok: false, error: error?.message || String(error) };
  } finally {
    activeUserSyncIds.delete(syncKey);
  }
}

async function getAccountRowById(accountId) {
  if (!accountId) return null;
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
  const row = result.rows[0] || null;
  if (!row) return null;
  return {
    ...row,
    freepbx_settings: (await User.getFreePbxSettingsByAccountId(row.account_id)) || {},
  };
}

// Manual “Sync now” trigger (async). Respects max concurrent across accounts.
export async function runFreePbxVoicemailSyncNowForAccountId(accountId, { reason = 'manual', mailboxes = null } = {}) {
  const maxConcurrent = getMaxConcurrent();
  const waitStartedAt = Date.now();
  // Wait for a slot (no random delays; strictly sequential if maxConcurrent=1).
  while (activeSync >= maxConcurrent) {
    if ((Date.now() - waitStartedAt) >= MAX_QUEUE_WAIT_MS) {
      await AccountSettings.mergeFreepbxSettings(accountId, {
        voicemail_last_result: {
          ok: false,
          error: 'Voicemail sync timed out waiting for an available worker slot.',
          reason,
        },
        voicemail_sync_in_progress: false,
        voicemail_sync_started_at: null,
      }).catch(() => {});
      logger.warn({ accountId, reason, maxConcurrent }, 'Voicemail sync queue wait timed out');
      return { ok: false, error: 'queue-timeout' };
    }
    await sleep(500);
  }
  activeSync += 1;
  try {
    const row = await getAccountRowById(accountId);
    if (!row) return { ok: false, error: 'Account not found' };
    return await doSyncForAccount(row, { reason, mailboxes });
  } finally {
    activeSync -= 1;
  }
}

export async function runFreePbxVoicemailSyncTick() {
  if (syncTickInFlight) return;
  syncTickInFlight = true;

  try {
    const maxConcurrent = getMaxConcurrent();
    if (activeSync >= maxConcurrent) return;

    const slots = Math.max(maxConcurrent - activeSync, 0);
    if (!slots) return;

    // Select voicemail-enabled accounts that are DUE, most-overdue first. Ordering by
    // voicemail_next_sync_at (rather than account age with a fixed candidate window)
    // guarantees every account is serviced fairly and scales to any number of accounts:
    // no account can be starved regardless of how old it is or how many accounts exist.
    //
    // voicemail_enabled / voicemail_next_sync_at / ssh_* presence are stored in plaintext
    // within freepbx_settings, so they are safe to filter and order on directly. SSH
    // secrets are encrypted at rest, so decrypted settings are loaded via
    // getFreePbxSettingsByAccountId just before the sync runs.
    const dueResult = await query(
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
      WHERE (a.freepbx_settings->>'voicemail_enabled') = 'true'
        AND COALESCE(a.freepbx_settings->>'ssh_host', '') <> ''
        AND COALESCE(a.freepbx_settings->>'ssh_username', '') <> ''
        AND (
          COALESCE(a.freepbx_settings->>'ssh_password', '') <> ''
          OR COALESCE(a.freepbx_settings->>'ssh_private_key', '') <> ''
        )
        AND (
          a.freepbx_settings->>'voicemail_next_sync_at' IS NULL
          OR (a.freepbx_settings->>'voicemail_next_sync_at')::timestamptz <= now()
        )
      ORDER BY (a.freepbx_settings->>'voicemail_next_sync_at')::timestamptz ASC NULLS FIRST
      LIMIT $1
      `,
      [slots + 5]
    );

    for (const row of dueResult.rows) {
      if (activeSync >= maxConcurrent) break;
      // Skip accounts whose sync is already running (also guarded inside doSyncForAccount).
      if (activeUserSyncIds.has(row.account_id)) continue;

      // Reserve the concurrency slot synchronously so a single tick never over-launches,
      // then run the sync without blocking the tick so up to maxConcurrent run in parallel
      // and the next tick can keep filling freed slots.
      activeSync += 1;
      void (async () => {
        try {
          const settings = (await User.getFreePbxSettingsByAccountId(row.account_id)) || {};
          const hasSshCreds =
            settings.ssh_host && settings.ssh_username && (settings.ssh_password || settings.ssh_private_key);
          if (settings.voicemail_enabled !== true || !hasSshCreds) return;
          await doSyncForAccount({ ...row, freepbx_settings: settings }, { reason: 'scheduled' });
        } catch (err) {
          logger.error(
            { accountId: row.account_id, error: err?.message || String(err) },
            'Scheduled FreePBX voicemail sync failed'
          );
        } finally {
          activeSync -= 1;
        }
      })();
    }
  } finally {
    syncTickInFlight = false;
  }
}

async function runProcessingOnce() {
  const result = await query(
    `
    SELECT id, user_id, account_id
    FROM voicemail_messages
    WHERE status = $1
      AND recording_path IS NOT NULL
    ORDER BY received_at ASC NULLS LAST, created_at ASC
    LIMIT 1
    `,
    [VOICEMAIL_STATUS.PENDING]
  );

  const row = result.rows[0];
  if (!row) return false;

  const id = row.id;
  const userId = row.user_id || null;
  const accountId = row.account_id || (userId ? await User.getAccountIdForUser(userId) : null);
  const freepbxSettings = await AccountSettings.getFreepbxSettings(accountId);

  // Mark processing before doing heavy work
  await VoicemailMessage.update(id, { accountId }, { status: VOICEMAIL_STATUS.PROCESSING }).catch(() => {});
  await VoicemailProcessingService.processVoicemailMessage({ id, userId, accountId, freepbxSettings });
  return true;
}

export async function runVoicemailProcessingTick() {
  if (processingTickInFlight) return;
  processingTickInFlight = true;
  try {
    const maxConcurrent = getMaxConcurrent();
    if (activeProcessing >= maxConcurrent) return;
    activeProcessing += 1;
    try {
      await runProcessingOnce();
    } finally {
      activeProcessing -= 1;
    }
  } finally {
    processingTickInFlight = false;
  }
}

export function scheduleFreePbxVoicemailJobs() {
  if (!syncHandle) {
    // Wake up often; per-account cadence is controlled by voicemail_next_sync_at.
    syncHandle = setInterval(() => {
      runFreePbxVoicemailSyncTick().catch((err) => {
        logger.error({ error: err?.message || String(err) }, 'FreePBX voicemail sync tick failed');
      });
    }, 60 * 1000);
    logger.info({ maxConcurrent: getMaxConcurrent() }, 'Scheduled FreePBX voicemail sync tick');
    runFreePbxVoicemailSyncTick().catch(() => {});
  }

  if (!processingHandle) {
    processingHandle = setInterval(() => {
      runVoicemailProcessingTick().catch((err) => {
        logger.error({ error: err?.message || String(err) }, 'Voicemail processing tick failed');
      });
    }, 30 * 1000);
    logger.info({ maxConcurrent: getMaxConcurrent() }, 'Scheduled voicemail processing tick');
    runVoicemailProcessingTick().catch(() => {});
  }
}

