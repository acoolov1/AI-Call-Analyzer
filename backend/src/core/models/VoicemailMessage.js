import { getPool, query } from '../../config/database.js';
import { NotFoundError } from '../../utils/errors.js';

export const VOICEMAIL_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
  // When an account has voicemail_transcription_enabled=false the sync upserts land
  // in this terminal-ish state. The 30s processing tick only picks up 'pending', so
  // these rows are invisible to Whisper. Toggling transcription back on flips them
  // to 'pending' via bulkTransitionTranscriptionStatus so they get picked up.
  TRANSCRIPTION_DISABLED: 'transcription_disabled',
};

function normalizeScope(scope = {}) {
  if (!scope || typeof scope !== 'object') return {};
  return {
    accountId: scope.accountId ? String(scope.accountId).trim() : null,
    userId: scope.userId ? String(scope.userId).trim() : null,
  };
}

function appendScopeClauses(scope = {}, params = [], alias = 'vm') {
  const clauses = [];
  const normalized = normalizeScope(scope);

  if (normalized.accountId) {
    params.push(normalized.accountId);
    clauses.push(`${alias}.account_id = $${params.length}`);
  }

  if (normalized.userId) {
    params.push(normalized.userId);
    clauses.push(
      `EXISTS (
        SELECT 1
        FROM user_extensions ue
        WHERE ue.user_id = $${params.length}
          AND ue.extension_id = ${alias}.extension_id
      )`
    );
  }

  return clauses;
}

function requireScopedList(scope = {}) {
  const normalized = normalizeScope(scope);
  if (!normalized.accountId && !normalized.userId) {
    throw new Error('Voicemail scope is required.');
  }
}

export class VoicemailMessage {
  static mapRow(row) {
    return {
      id: row.id,
      userId: row.user_id || null,
      accountId: row.account_id || null,
      siteId: row.site_id || null,
      extensionId: row.extension_id || null,
      mailbox: row.mailbox,
      vmContext: row.vm_context,
      folder: row.folder,
      msgId: row.msg_id,
      receivedAt: row.received_at ? row.received_at.toISOString() : null,
      callerId: row.caller_id || '',
      durationSeconds: row.duration_seconds ?? null,
      recordingPath: row.recording_path || null,
      metadataPath: row.metadata_path || null,
      pbxIdentity: row.pbx_identity || null,
      lastSeenAt: row.last_seen_at ? row.last_seen_at.toISOString() : null,
      listenedAt: row.listened_at ? row.listened_at.toISOString() : null,
      transcript: row.transcript || '',
      analysis: row.analysis || '',
      status: row.status || VOICEMAIL_STATUS.PENDING,
      processedAt: row.processed_at ? row.processed_at.toISOString() : null,
      error: row.error || null,
      emailSentAt: row.email_sent_at ? row.email_sent_at.toISOString() : null,
      createdAt: row.created_at ? row.created_at.toISOString() : null,
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    };
  }

  static async upsertDiscovery(data) {
    const {
      userId = null,
      accountId,
      siteId = null,
      extensionId = null,
      mailbox,
      vmContext = 'default',
      folder = 'INBOX',
      msgId,
      receivedAt = null,
      callerId = null,
      durationSeconds = null,
      recordingPath = null,
      metadataPath = null,
      pbxIdentity = null,
      // When false, newly-inserted rows land as 'transcription_disabled' instead
      // of 'pending' so the 30s processor never picks them up (no Whisper call).
      // Existing rows keep whatever status they already have — intentional, so a
      // row that's mid-processing isn't yanked out from under the pipeline.
      transcriptionEnabled = true,
    } = data;

    const safeAccountId = accountId ? String(accountId).trim() : '';
    if (!safeAccountId) {
      throw new Error('accountId is required for voicemail discovery');
    }

    const safeUserId = userId ? String(userId).trim() : null;
    const safeSiteId = siteId ? String(siteId).trim() : null;
    const safeExtensionId = extensionId ? String(extensionId).trim() : null;
    const safeMailbox = String(mailbox || '').trim();
    const safeContext = String(vmContext || 'default').trim() || 'default';
    const safeFolder = String(folder || 'INBOX').trim() || 'INBOX';
    const safeMsgId = String(msgId || '').trim();
    const safeIdentity = pbxIdentity != null && String(pbxIdentity).trim() ? String(pbxIdentity).trim() : null;
    const safeMetadataPath = metadataPath ? String(metadataPath) : null;
    const initialStatus = transcriptionEnabled === false
      ? VOICEMAIL_STATUS.TRANSCRIPTION_DISABLED
      : VOICEMAIL_STATUS.PENDING;

    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const slotResult = await client.query(
        `
        INSERT INTO voicemail_messages (
          user_id, account_id, site_id, extension_id, mailbox, vm_context, folder, msg_id,
          received_at, caller_id, duration_seconds, recording_path,
          metadata_path, pbx_identity, last_seen_at,
          status, created_at, updated_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12,
          $13, NULL, NOW(),
          $14, NOW(), NOW()
        )
        ON CONFLICT (account_id, vm_context, mailbox, folder, msg_id)
        DO UPDATE SET
          user_id = COALESCE(EXCLUDED.user_id, voicemail_messages.user_id),
          site_id = COALESCE(EXCLUDED.site_id, voicemail_messages.site_id),
          extension_id = COALESCE(EXCLUDED.extension_id, voicemail_messages.extension_id),
          received_at = COALESCE(EXCLUDED.received_at, voicemail_messages.received_at),
          caller_id = COALESCE(EXCLUDED.caller_id, voicemail_messages.caller_id),
          duration_seconds = COALESCE(EXCLUDED.duration_seconds, voicemail_messages.duration_seconds),
          recording_path = COALESCE(EXCLUDED.recording_path, voicemail_messages.recording_path),
          metadata_path = COALESCE(EXCLUDED.metadata_path, voicemail_messages.metadata_path),
          last_seen_at = NOW(),
          updated_at = NOW()
        RETURNING *
        `,
        [
          safeUserId,
          safeAccountId,
          safeSiteId,
          safeExtensionId,
          safeMailbox,
          safeContext,
          safeFolder,
          safeMsgId,
          receivedAt ? new Date(receivedAt) : null,
          callerId,
          durationSeconds,
          recordingPath,
          safeMetadataPath,
          initialStatus,
        ]
      );

      let currentRow = slotResult.rows[0];

      if (safeIdentity) {
        const identityResult = await client.query(
          `
          SELECT id
          FROM voicemail_messages
          WHERE account_id = $1
            AND mailbox = $2
            AND vm_context = $3
            AND pbx_identity = $4
          LIMIT 1
          `,
          [safeAccountId, safeMailbox, safeContext, safeIdentity]
        );

        const identityId = identityResult.rows[0]?.id || null;
        if (identityId && identityId !== currentRow.id) {
          await client.query(`DELETE FROM voicemail_messages WHERE id = $1`, [currentRow.id]);

          const movedResult = await client.query(
            `
            UPDATE voicemail_messages
            SET user_id = COALESCE($2, user_id),
                site_id = COALESCE($3, site_id),
                extension_id = COALESCE($4, extension_id),
                folder = $5,
                msg_id = $6,
                received_at = COALESCE($7, received_at),
                caller_id = COALESCE($8, caller_id),
                duration_seconds = COALESCE($9, duration_seconds),
                recording_path = COALESCE($10, recording_path),
                metadata_path = COALESCE($11, metadata_path),
                pbx_identity = $12,
                last_seen_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
            RETURNING *
            `,
            [
              identityId,
              safeUserId,
              safeSiteId,
              safeExtensionId,
              safeFolder,
              safeMsgId,
              receivedAt ? new Date(receivedAt) : null,
              callerId,
              durationSeconds,
              recordingPath,
              safeMetadataPath,
              safeIdentity,
            ]
          );
          currentRow = movedResult.rows[0];
        } else {
          const setIdentityResult = await client.query(
            `
            UPDATE voicemail_messages vm
            SET user_id = COALESCE($2, vm.user_id),
                site_id = COALESCE($3, vm.site_id),
                extension_id = COALESCE($4, vm.extension_id),
                pbx_identity = COALESCE(vm.pbx_identity, $5),
                last_seen_at = NOW(),
                updated_at = NOW()
            WHERE vm.id = $1
              AND NOT EXISTS (
                SELECT 1
                FROM voicemail_messages v2
                WHERE v2.account_id = $6
                  AND v2.mailbox = $7
                  AND v2.vm_context = $8
                  AND v2.pbx_identity = $5
                  AND v2.id <> vm.id
              )
            RETURNING *
            `,
            [currentRow.id, safeUserId, safeSiteId, safeExtensionId, safeIdentity, safeAccountId, safeMailbox, safeContext]
          );

          if (setIdentityResult.rows[0]) {
            currentRow = setIdentityResult.rows[0];
          }
        }
      }

      await client.query('COMMIT');
      return this.mapRow(currentRow);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async findById(id, scope = {}) {
    const params = [id];
    const clauses = ['vm.id = $1', ...appendScopeClauses(scope, params, 'vm')];
    const result = await query(
      `
      SELECT vm.*
      FROM voicemail_messages vm
      WHERE ${clauses.join(' AND ')}
      LIMIT 1
      `,
      params
    );
    if (result.rows.length === 0) throw new NotFoundError('VoicemailMessage');
    return this.mapRow(result.rows[0]);
  }

  static async listByMailbox({ accountId = null, userId = null, mailbox, vmContext = 'default', folders = ['INBOX', 'Old'], limit = 50, offset = 0 }) {
    requireScopedList({ accountId, userId });
    const safeFolders = Array.isArray(folders) && folders.length ? folders.map(String) : ['INBOX'];
    const params = [];
    const clauses = appendScopeClauses({ accountId, userId }, params, 'vm');

    params.push(String(mailbox));
    clauses.push(`vm.mailbox = $${params.length}`);
    params.push(String(vmContext));
    clauses.push(`vm.vm_context = $${params.length}`);
    params.push(safeFolders);
    clauses.push(`vm.folder = ANY($${params.length}::text[])`);
    params.push(Number(limit) || 50);
    const limitIdx = params.length;
    params.push(Number(offset) || 0);
    const offsetIdx = params.length;

    const result = await query(
      `
      SELECT vm.*
      FROM voicemail_messages vm
      WHERE ${clauses.join(' AND ')}
      ORDER BY vm.received_at DESC NULLS LAST, vm.created_at DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
      `,
      params
    );
    return result.rows.map(this.mapRow);
  }

  static async listMailboxesWithCounts({ accountId = null, userId = null, vmContext = 'default' }) {
    requireScopedList({ accountId, userId });
    const params = [];
    const clauses = appendScopeClauses({ accountId, userId }, params, 'vm');
    params.push(String(vmContext));
    clauses.push(`vm.vm_context = $${params.length}`);

    const result = await query(
      `
      SELECT vm.mailbox,
             COUNT(*)::int as total,
             SUM(CASE WHEN vm.folder = 'INBOX' AND vm.listened_at IS NULL THEN 1 ELSE 0 END)::int as inbox_count,
             SUM(CASE WHEN vm.folder = 'Old' OR vm.listened_at IS NOT NULL THEN 1 ELSE 0 END)::int as old_count,
             MAX(vm.received_at) as last_received_at
      FROM voicemail_messages vm
      WHERE ${clauses.join(' AND ')}
      GROUP BY vm.mailbox
      ORDER BY last_received_at DESC NULLS LAST, vm.mailbox ASC
      `,
      params
    );
    return result.rows.map((r) => ({
      mailbox: r.mailbox,
      total: r.total || 0,
      inboxCount: r.inbox_count || 0,
      oldCount: r.old_count || 0,
      lastReceivedAt: r.last_received_at ? r.last_received_at.toISOString() : null,
    }));
  }

  static async countUnreadByUser(userId, vmContext = 'default') {
    const result = await query(
      `
      SELECT COUNT(*)::int AS count
      FROM voicemail_messages vm
      WHERE vm.vm_context = $2
        AND vm.folder = 'INBOX'
        AND vm.listened_at IS NULL
        AND EXISTS (
          SELECT 1
          FROM user_extensions ue
          WHERE ue.user_id = $1
            AND ue.extension_id = vm.extension_id
        )
      `,
      [String(userId), String(vmContext)]
    );
    return Number(result.rows?.[0]?.count || 0);
  }

  static async countUnreadByAccount(accountId, vmContext = 'default') {
    const result = await query(
      `
      SELECT COUNT(*)::int AS count
      FROM voicemail_messages
      WHERE account_id = $1
        AND vm_context = $2
        AND folder = 'INBOX'
        AND listened_at IS NULL
      `,
      [String(accountId), String(vmContext)]
    );
    return Number(result.rows?.[0]?.count || 0);
  }

  static async update(id, scope = {}, updates = {}) {
    const allowed = [
      'transcript',
      'analysis',
      'status',
      'processedAt',
      'error',
      'recordingPath',
      'metadataPath',
      'folder',
      'msgId',
      'durationSeconds',
      'callerId',
      'receivedAt',
      'listenedAt',
      'userId',
      'siteId',
      'extensionId',
      'emailSentAt',
    ];
    const setClauses = [];
    const params = [id];
    let idx = 2;

    for (const key of allowed) {
      if (updates[key] === undefined) continue;
      const dbKey =
        key === 'processedAt' ? 'processed_at' :
        key === 'recordingPath' ? 'recording_path' :
        key === 'metadataPath' ? 'metadata_path' :
        key === 'durationSeconds' ? 'duration_seconds' :
        key === 'callerId' ? 'caller_id' :
        key === 'receivedAt' ? 'received_at' :
        key === 'listenedAt' ? 'listened_at' :
        key === 'msgId' ? 'msg_id' :
        key === 'userId' ? 'user_id' :
        key === 'siteId' ? 'site_id' :
        key === 'extensionId' ? 'extension_id' :
        key === 'emailSentAt' ? 'email_sent_at' :
        key;
      setClauses.push(`${dbKey} = $${idx}`);
      const value = updates[key];
      if (key === 'processedAt' || key === 'receivedAt' || key === 'listenedAt' || key === 'emailSentAt') {
        params.push(value ? new Date(value) : null);
      } else {
        params.push(value);
      }
      idx += 1;
    }

    setClauses.push('updated_at = NOW()');
    const clauses = ['vm.id = $1', ...appendScopeClauses(scope, params, 'vm')];
    const result = await query(
      `
      UPDATE voicemail_messages vm
      SET ${setClauses.join(', ')}
      WHERE ${clauses.join(' AND ')}
      RETURNING vm.*
      `,
      params
    );
    if (result.rows.length === 0) throw new NotFoundError('VoicemailMessage');
    return this.mapRow(result.rows[0]);
  }

  /**
   * Flip any failed rows whose error looks retryable (OpenAI billing/quota/rate-limit,
   * transient network, 5xx) back to `pending`, so the existing 30s processing tick
   * will pick them up on the next iteration.
   *
   * Called opportunistically by the voicemail-list fetch endpoint: whenever a user
   * loads their voicemail view, we take this as a signal to give stuck rows another
   * try. If OpenAI is still broken, the retry will fail again and the same error
   * gets re-stored; the UI sees no change. If billing has been fixed since, the
   * retry succeeds and the transcript appears without any admin intervention.
   *
   * Scoped by the same {accountId, userId, mailbox, vmContext, folders} filter as
   * the list query so a fetch for one mailbox only touches rows in that mailbox.
   *
   * The regex intentionally excludes hard failures (missing recording, permission
   * denied, unsupported audio, etc.) — those would just re-fail and burn tokens
   * once OpenAI billing recovers.
   */
  static async requeueRetryableFailures({
    accountId = null,
    userId = null,
    mailbox = null,
    vmContext = null,
    folders = null,
  } = {}) {
    if (!accountId && !userId) return 0;
    const params = [];
    const clauses = appendScopeClauses({ accountId, userId }, params, 'vm');
    clauses.push(`vm.status = 'failed'`);
    clauses.push(`vm.recording_path IS NOT NULL`);
    // Only requeue known-transient / billing errors. Hard failures stay failed.
    clauses.push(
      `vm.error ~* '(429|insufficient_quota|rate[_ ]?limit|no credits|quota exceeded|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|network|timeout|bad gateway|service unavailable|internal server error|\\b50[0-9]\\b)'`
    );
    if (mailbox) {
      params.push(String(mailbox));
      clauses.push(`vm.mailbox = $${params.length}`);
    }
    if (vmContext) {
      params.push(String(vmContext));
      clauses.push(`vm.vm_context = $${params.length}`);
    }
    if (Array.isArray(folders) && folders.length) {
      params.push(folders.map(String));
      clauses.push(`vm.folder = ANY($${params.length}::text[])`);
    }

    const result = await query(
      `
      UPDATE voicemail_messages vm
         SET status = 'pending',
             error = NULL,
             processed_at = NULL,
             updated_at = NOW()
       WHERE ${clauses.join(' AND ')}
      RETURNING vm.id
      `,
      params
    );
    return result.rowCount || 0;
  }

  /**
   * Flip pending ↔ transcription_disabled rows for an account when the super admin
   * toggles voicemail_transcription_enabled. Already-'completed' rows are left alone
   * (nothing to undo — the transcript already exists) and 'failed' rows are preserved
   * so the UI still shows the error. 'processing' rows are also left alone — if the
   * processor is mid-Whisper-call we let it finish rather than racing with it.
   *
   * enabled=true  → flip 'transcription_disabled' back to 'pending' so the 30s tick
   *                 picks them up and transcribes them on the next pass.
   * enabled=false → flip 'pending' to 'transcription_disabled' so no OpenAI calls
   *                 happen for already-queued voicemails on this account.
   *
   * Returns the number of rows flipped.
   */
  static async bulkTransitionTranscriptionStatus(accountId, enabled) {
    if (!accountId) return 0;
    const safeAccountId = String(accountId).trim();
    if (!safeAccountId) return 0;

    if (enabled) {
      const result = await query(
        `
        UPDATE voicemail_messages
           SET status = $2,
               error = NULL,
               processed_at = NULL,
               updated_at = NOW()
         WHERE account_id = $1
           AND status = $3
        RETURNING id
        `,
        [safeAccountId, VOICEMAIL_STATUS.PENDING, VOICEMAIL_STATUS.TRANSCRIPTION_DISABLED]
      );
      return result.rowCount || 0;
    }

    const result = await query(
      `
      UPDATE voicemail_messages
         SET status = $2,
             updated_at = NOW()
       WHERE account_id = $1
         AND status = $3
      RETURNING id
      `,
      [safeAccountId, VOICEMAIL_STATUS.TRANSCRIPTION_DISABLED, VOICEMAIL_STATUS.PENDING]
    );
    return result.rowCount || 0;
  }

  static async deleteById(id, scope = {}) {
    const params = [id];
    const clauses = ['vm.id = $1', ...appendScopeClauses(scope, params, 'vm')];
    await query(
      `
      DELETE FROM voicemail_messages vm
      WHERE ${clauses.join(' AND ')}
      `,
      params
    );
    return true;
  }

  /**
   * Delete ALL voicemail rows for a single mailbox (both folders), scoped to the caller.
   * The {accountId}/{userId} scope is applied via appendScopeClauses, so a regular user
   * (scope.userId set) can only ever remove rows for a mailbox tied to one of THEIR
   * extensions — a safety net on top of the controller's authorization check.
   * Returns the number of rows deleted.
   */
  static async deleteByMailbox(scope = {}, mailbox, vmContext = 'default') {
    requireScopedList(scope);
    const params = [];
    const clauses = appendScopeClauses(scope, params, 'vm');
    params.push(String(mailbox));
    clauses.push(`vm.mailbox = $${params.length}`);
    params.push(String(vmContext));
    clauses.push(`vm.vm_context = $${params.length}`);
    const result = await query(
      `
      DELETE FROM voicemail_messages vm
      WHERE ${clauses.join(' AND ')}
      RETURNING vm.id
      `,
      params
    );
    return result.rowCount || 0;
  }

  /**
   * List voicemail rows (with their PBX file paths) for a set of mailboxes whose message
   * is OLDER than the given cutoff. Used by the per-type voicemail auto-delete job; it is
   * an account-scoped system operation (no per-user scope) and relies on the authoritative
   * DB `received_at` timestamp so retention is driven by data, not by scanning the PBX.
   */
  static async listDeletableOlderThan({ accountId, mailboxes, vmContext = 'default', cutoffIso }) {
    if (!accountId || !Array.isArray(mailboxes) || mailboxes.length === 0 || !cutoffIso) return [];
    const result = await query(
      `
      SELECT id, mailbox, folder, msg_id, recording_path, metadata_path
      FROM voicemail_messages
      WHERE account_id = $1
        AND vm_context = $2
        AND mailbox = ANY($3::text[])
        AND received_at IS NOT NULL
        AND received_at < $4::timestamptz
      ORDER BY received_at ASC
      `,
      [String(accountId), String(vmContext), mailboxes.map(String), String(cutoffIso)]
    );
    return result.rows.map((r) => ({
      id: r.id,
      mailbox: r.mailbox,
      folder: r.folder,
      msgId: r.msg_id,
      recordingPath: r.recording_path || null,
      metadataPath: r.metadata_path || null,
    }));
  }

  /** Hard-delete voicemail rows by id (account-scoped system operation). */
  static async deleteByIds(accountId, ids) {
    if (!accountId || !Array.isArray(ids) || ids.length === 0) return 0;
    const result = await query(
      `DELETE FROM voicemail_messages WHERE account_id = $1 AND id = ANY($2::uuid[])`,
      [String(accountId), ids]
    );
    return result.rowCount || 0;
  }

  static async deleteByMailboxFolderMsgIdExcept(accountId, vmContext, mailbox, folder, msgId, exceptId) {
    await query(
      `
      DELETE FROM voicemail_messages
      WHERE account_id = $1
        AND vm_context = $2
        AND mailbox = $3
        AND folder = $4
        AND msg_id = $5
        AND id != $6
      `,
      [String(accountId), String(vmContext), String(mailbox), String(folder), String(msgId), exceptId]
    );
    return true;
  }
}

