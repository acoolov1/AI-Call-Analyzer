import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { resolveTargetAccountId, resolveTargetUserId } from '../../../utils/account-scope.js';
import { FreePbxVoicemailService } from '../services/freepbx-voicemail.service.js';
import { ExtensionDisplayNameService } from '../../../core/services/extension-display-name.service.js';
import { logger } from '../../../utils/logger.js';
import { VoicemailMessage } from '../../../core/models/VoicemailMessage.js';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { runFreePbxVoicemailSyncNowForAccountId } from '../jobs/freepbx-voicemail.job.js';
import { requirePermission } from '../../../utils/require-permission.js';
import { isValidUuid } from '../../../utils/uuid.js';
import { query as dbQuery } from '../../../config/database.js';
import { Extension } from '../../../core/models/Extension.js';

const MIN_STALE_SYNC_MS = 15 * 60 * 1000;

const ACCOUNT_WIDE_VOICEMAIL_ROLES = new Set([
  'super_admin',
  'admin',
  'account_owner',
  'account_admin',
]);

async function resolveVoicemailScope(req) {
  const accountId = await resolveTargetAccountId(req);
  const role = req.user?.role;
  const scopeMode = String(req.query?.scope || '').trim().toLowerCase();

  // super_admin: optional ?scope=user|self override to drill into a specific user.
  // Only drill in when a real (UUID) user was selected; otherwise (e.g. an account-only
  // preview or an account with no owner yet) fall through to account-wide scope below so
  // the request returns the whole account instead of crashing on a non-user sentinel.
  if (role === 'super_admin' && (scopeMode === 'self' || scopeMode === 'user')) {
    const requestedUserId = String(req.query?.userId || '').trim();
    if (isValidUuid(requestedUserId)) {
      const userId = await resolveTargetUserId(req);
      if (userId) return { accountId, userId };
    }
    return { accountId };
  }

  // Account-wide roles: see every mailbox in the resolved account
  if (ACCOUNT_WIDE_VOICEMAIL_ROLES.has(role)) {
    return { accountId };
  }

  // Regular `user`: only their assigned extensions in the active account
  return { accountId, userId: req.user?.id || null };
}

/**
 * For a resolved voicemail scope, decide whether a sync should run and which mailboxes
 * it should cover:
 *   - Account-wide scope (admins / owners / super_admin account preview): sync ALL
 *     mailboxes (mailboxes = null), exactly as before.
 *   - Per-user scope (regular users, or super_admin drilled into a specific user): sync
 *     ONLY that user's voicemail-enabled attached extensions. If they have none (e.g. a
 *     brand-new user with no extension attached yet), there is nothing to sync and the
 *     page should simply display what it already has.
 * Returns { perUser: boolean, mailboxes: string[] | null }.
 */
async function resolveSyncTargets(scope, accountId) {
  if (scope?.userId) {
    const mailboxes = await Extension.findVoicemailMailboxNumbersForUser(scope.userId, accountId);
    return { perUser: true, mailboxes };
  }
  return { perUser: false, mailboxes: null };
}

function isStaleVoicemailSync(settings) {
  if (!settings?.voicemail_sync_in_progress) return false;

  const startedAtRaw = settings?.voicemail_sync_started_at || null;
  if (!startedAtRaw) return true;

  const startedAtMs = new Date(startedAtRaw).getTime();
  if (!Number.isFinite(startedAtMs)) return true;

  const intervalMinutes = Number.parseInt(String(settings?.voicemail_sync_interval_minutes ?? 5), 10);
  const intervalMs = Number.isFinite(intervalMinutes) && intervalMinutes > 0 ? intervalMinutes * 60 * 1000 : 5 * 60 * 1000;
  const staleAfterMs = Math.max(MIN_STALE_SYNC_MS, intervalMs * 3);

  return (Date.now() - startedAtMs) >= staleAfterMs;
}

export class FreePbxVoicemailController {
  static async mailboxes(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.voicemail_enabled) {
        return res.json({ success: true, data: { mailboxes: [] } });
      }
      const hasSshCreds = settings?.ssh_host && settings?.ssh_username && (settings?.ssh_password || settings?.ssh_private_key);
      if (!hasSshCreds) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to read voicemail.',
        });
      }

      const mailboxes = await FreePbxVoicemailService.listMailboxes(settings);
      return res.json({ success: true, data: { mailboxes } });
    } catch (err) {
      next(err);
    }
  }

  // DB-first mailbox list (no SSH). Used for fast UI load.
  static async mailboxesDb(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.view');
      const accountId = await resolveTargetAccountId(req);
      const scope = await resolveVoicemailScope(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const voicemailEnabled = Boolean(settings?.voicemail_enabled);
      if (!voicemailEnabled) {
        return res.json({ success: true, data: { mailboxes: [], voicemailEnabled: false, canSync: false } });
      }

      // Whether the voicemail page should trigger a sync for the current viewer.
      // Account-wide roles always can; a regular user can only when they actually have
      // at least one voicemail-enabled extension attached in this account.
      const { perUser, mailboxes: syncMailboxes } = await resolveSyncTargets(scope, accountId);
      const canSync = perUser ? syncMailboxes.length > 0 : true;

      const vmContext = FreePbxVoicemailService.getVoicemailConfig(settings).context;
      const dbMailboxes = await VoicemailMessage.listMailboxesWithCounts({ ...scope, vmContext });
      const nameMap = await ExtensionDisplayNameService.listByAccount(accountId);
      const mailboxes = dbMailboxes.map((mb) => ({
        ...mb,
        name: nameMap.get(mb.mailbox)?.assignedUserName || nameMap.get(mb.mailbox)?.displayName || null,
      }));
      return res.json({ success: true, data: { mailboxes, voicemailEnabled: true, canSync } });
    } catch (err) {
      next(err);
    }
  }

  static async syncNow(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.view');
      const accountId = await resolveTargetAccountId(req);
      const scope = await resolveVoicemailScope(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.voicemail_enabled) {
        return res.json({ success: true, message: 'Voicemail is disabled for this account.', data: { synced: false } });
      }

      const hasSshCreds = settings?.ssh_host && settings?.ssh_username && (settings?.ssh_password || settings?.ssh_private_key);
      if (!hasSshCreds) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to sync voicemail.',
        });
      }

      // Decide scope: account-wide (admins/owners) vs per-user (regular users). A regular
      // user with no voicemail-enabled extension attached has nothing to sync — return
      // immediately WITHOUT touching the PBX or setting the in-progress flag, so the page
      // just displays whatever it already has instead of kicking off a crawl.
      const { perUser, mailboxes } = await resolveSyncTargets(scope, accountId);
      if (perUser && (!mailboxes || mailboxes.length === 0)) {
        return res.json({
          success: true,
          message: 'No voicemail-enabled mailboxes assigned to this user; nothing to sync.',
          data: { synced: false },
        });
      }

      // If already syncing, return immediately unless the flag is stale from a prior interrupted process.
      if (settings?.voicemail_sync_in_progress) {
        if (isStaleVoicemailSync(settings)) {
          await AccountSettings.mergeFreepbxSettings(accountId, {
            voicemail_sync_in_progress: false,
            voicemail_sync_started_at: null,
          }).catch(() => {});
        } else {
        return res.json({ success: true, message: 'Voicemail sync already in progress.', data: { synced: true } });
        }
      }

      // Mark in-progress for immediate UI feedback.
      const startedAt = new Date();
      await AccountSettings.mergeFreepbxSettings(accountId, {
        voicemail_sync_in_progress: true,
        voicemail_sync_started_at: startedAt.toISOString(),
      }).catch(() => {});

      // Kick off background sync (returns immediately). Regular users sync only their own
      // mailboxes; account-wide roles sync everything (mailboxes = null).
      runFreePbxVoicemailSyncNowForAccountId(accountId, {
        reason: perUser ? 'manual-user' : 'manual',
        mailboxes: perUser ? mailboxes : null,
      }).catch(() => {});
      return res.json({ success: true, message: 'Voicemail sync started.', data: { synced: true, startedAt: startedAt.toISOString() } });
    } catch (err) {
      next(err);
    }
  }

  // DB-first message list (no SSH). Used for fast mailbox browsing.
  static async messagesDb(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.view');
      const accountId = await resolveTargetAccountId(req);
      const scope = await resolveVoicemailScope(req);
      const mailbox = String(req.query.mailbox || '').trim();
      if (!mailbox) {
        return res.status(400).json({ success: false, error: 'mailbox is required' });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.voicemail_enabled) {
        return res.json({ success: true, data: { messages: [] } });
      }

      const limit = Math.min(Number.parseInt(String(req.query.limit || '200'), 10) || 200, 500);
      const offset = Math.max(Number.parseInt(String(req.query.offset || '0'), 10) || 0, 0);

      const { context, folders } = FreePbxVoicemailService.getVoicemailConfig(settings);

      // Opportunistic auto-recovery: if OpenAI billing / a transient error stopped
      // some transcriptions, viewing this mailbox flips those rows back to `pending`
      // so the 30s processing tick retries them. Hard failures (missing recording,
      // permission errors, etc.) are intentionally NOT requeued. Best-effort — a
      // failure here must never block the list fetch.
      try {
        const requeued = await VoicemailMessage.requeueRetryableFailures({
          ...scope,
          mailbox,
          vmContext: context,
          folders,
        });
        if (requeued > 0) {
          logger.info(
            { accountId, mailbox, requeued },
            'Requeued retryable failed voicemails on mailbox view'
          );
        }
      } catch (requeueErr) {
        logger.warn(
          { accountId, mailbox, error: requeueErr?.message },
          'Voicemail auto-requeue failed (non-fatal)'
        );
      }

      const rows = await VoicemailMessage.listByMailbox({ ...scope, mailbox, vmContext: context, folders, limit, offset });
      return res.json({ success: true, data: { messages: rows } });
    } catch (err) {
      next(err);
    }
  }

  static async audio(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.view');
      const accountId = await resolveTargetAccountId(req);
      const scope = await resolveVoicemailScope(req);
      const { id } = req.params;
      const vm = await VoicemailMessage.findById(id, scope);
      if (!vm?.recordingPath) {
        return res.status(404).json({ success: false, error: 'Voicemail recording not available' });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const sshConfig = FreePbxSshService.getSshConfig(settings);
      const remotePath = String(vm.recordingPath);

      const rangeHeader = req.headers.range;
      const parseRange = (rangeValue, totalSize) => {
        if (!rangeValue) return null;
        const m = String(rangeValue).match(/^bytes=(\d*)-(\d*)$/);
        if (!m) return { invalid: true };
        const startRaw = m[1];
        const endRaw = m[2];

        if (!startRaw && endRaw) {
          const suffixLen = Number.parseInt(endRaw, 10);
          if (!Number.isFinite(suffixLen) || suffixLen <= 0) return { invalid: true };
          const start = Math.max(totalSize - suffixLen, 0);
          const end = totalSize - 1;
          return { start, end };
        }

        const start = startRaw ? Number.parseInt(startRaw, 10) : 0;
        const end = endRaw ? Number.parseInt(endRaw, 10) : totalSize - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < 0) return { invalid: true };
        if (start >= totalSize || start > end) return { invalid: true };
        return { start, end: Math.min(end, totalSize - 1) };
      };

      const { default: SftpClient } = await import('ssh2-sftp-client');
      const sftp = new SftpClient(`vm-audio-${id}`);
      await sftp.connect({ ...sshConfig, privateKey: sshConfig.privateKey });

      try {
        const stat = await sftp.stat(remotePath);
        const totalSize = Number(stat?.size || 0);
        if (!totalSize) {
          return res.status(404).json({ success: false, error: 'Voicemail recording not found' });
        }

        const parsed = parseRange(rangeHeader, totalSize);
        if (parsed?.invalid) {
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          return res.status(416).end();
        }

        const start = parsed?.start ?? 0;
        const end = parsed?.end ?? (totalSize - 1);
        const chunkSize = end - start + 1;
        const hasRange = Boolean(parsed);

        const filename = `${vm.mailbox}-${vm.msgId}.wav`;
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
        res.setHeader('Accept-Ranges', 'bytes');

        if (hasRange) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
          res.setHeader('Content-Length', String(chunkSize));
        } else {
          res.status(200);
          res.setHeader('Content-Length', String(totalSize));
        }

        const stream = sftp.createReadStream(remotePath, { start, end });
        stream.on('error', async (e) => {
          try {
            await sftp.end();
          } catch {}
          next(e);
        });
        stream.on('close', async () => {
          try {
            await sftp.end();
          } catch {}
        });
        stream.pipe(res);
      } catch (err) {
        await sftp.end().catch(() => {});
        throw err;
      }
    } catch (err) {
      next(err);
    }
  }

  static async markAsListened(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.view');
      const accountId = await resolveTargetAccountId(req);
      const scope = await resolveVoicemailScope(req);
      const { id } = req.params;
      const vm = await VoicemailMessage.findById(id, scope);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const isInbox = vm.folder === 'INBOX';
      const hasPaths = Boolean(vm.recordingPath || vm.metadataPath);

      logger.debug({ messageId: id, accountId, folder: vm.folder, hasPaths }, '[voicemail] markAsListened');

      if (isInbox && hasPaths) {
        const hasSshCreds =
          settings?.ssh_host && settings?.ssh_username && (settings?.ssh_password || settings?.ssh_private_key);
        if (!hasSshCreds) {
          logger.warn({ accountId }, '[voicemail] markAsListened: missing SSH creds');
          return res.status(400).json({
            success: false,
            error: 'SSH host, username, and password or private key are required to move voicemail to Old on PBX.',
          });
        }
        const { newMsgId } = await FreePbxVoicemailService.moveVoicemailToOldOnPbx(settings, {
          metadataPath: vm.metadataPath,
          recordingPath: vm.recordingPath,
          msgId: vm.msgId,
        });
        // Do not delete (Old, vm.msgId) — that's a different message (e.g. previous Old/msg0000). We use a new slot so no conflict.
        // Only clear the new slot if something already took it (e.g. sync), so we can take that key.
        await VoicemailMessage.deleteByMailboxFolderMsgIdExcept(
          accountId,
          vm.vmContext,
          vm.mailbox,
          'Old',
          newMsgId,
          id
        );
        // Paths and msg_id now point to the new slot in Old (we don't overwrite existing Old/msg* files)
        const toOldPath = (p) => {
          if (!p) return p;
          const s = String(p).replace(/\/INBOX\/?/, '/Old/');
          return s.replace(new RegExp(`/${vm.msgId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.|$)`), `/${newMsgId}$1`);
        };
        const updates = {
          listenedAt: new Date(),
          folder: 'Old',
          msgId: newMsgId,
        };
        if (vm.recordingPath) updates.recordingPath = toOldPath(vm.recordingPath);
        if (vm.metadataPath) updates.metadataPath = toOldPath(vm.metadataPath);
        await VoicemailMessage.update(id, scope, updates);
        logger.debug({ messageId: id, newMsgId }, '[voicemail] markAsListened: moved to Old and updated DB');
      } else {
        await VoicemailMessage.update(id, scope, { listenedAt: new Date() });
        logger.debug({ messageId: id }, '[voicemail] markAsListened: set listened_at only');
      }
      return res.json({ success: true });
    } catch (err) {
      logger.error({ err, messageId: req.params?.id }, '[voicemail] markAsListened failed');
      next(err);
    }
  }

  static async deleteMessage(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.delete');
      const accountId = await resolveTargetAccountId(req);
      const { id } = req.params;

      const vm = await VoicemailMessage.findById(id, { accountId });
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.voicemail_enabled) {
        return res.status(400).json({ success: false, error: 'Voicemail is disabled for this account.' });
      }

      const hasSshCreds =
        settings?.ssh_host && settings?.ssh_username && (settings?.ssh_password || settings?.ssh_private_key);
      if (!hasSshCreds) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to delete voicemail on PBX.',
        });
      }

      await FreePbxVoicemailService.deleteVoicemailOnPbx(settings, {
        metadataPath: vm.metadataPath,
        recordingPath: vm.recordingPath,
        msgId: vm.msgId,
      });

      await VoicemailMessage.deleteById(id, { accountId });
      return res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Delete ALL voicemails for a single mailbox (both folders) — the per-mailbox "clear"
   * action. Mirrors deleteMessage's guards, plus an authorization check: a regular user
   * may only clear a mailbox belonging to one of their own voicemail-enabled extensions;
   * account-wide roles may clear any mailbox in the resolved account.
   */
  static async deleteMailbox(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.delete');
      const accountId = await resolveTargetAccountId(req);
      const scope = await resolveVoicemailScope(req);
      const mailbox = String(req.params.mailbox || '').trim();
      if (!/^\d{1,10}$/.test(mailbox)) {
        return res.status(400).json({ success: false, error: 'Invalid mailbox.' });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.voicemail_enabled) {
        return res.status(400).json({ success: false, error: 'Voicemail is disabled for this account.' });
      }

      const hasSshCreds =
        settings?.ssh_host && settings?.ssh_username && (settings?.ssh_password || settings?.ssh_private_key);
      if (!hasSshCreds) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to delete voicemail on PBX.',
        });
      }

      // Regular users (scope.userId set) can only clear a mailbox that is one of their own
      // voicemail-enabled extensions. Account-wide roles skip this and may clear any mailbox.
      if (scope.userId) {
        const allowed = await Extension.findVoicemailMailboxNumbersForUser(scope.userId, accountId);
        if (!allowed.includes(mailbox)) {
          return res.status(403).json({ success: false, error: 'You can only delete voicemails for your own mailbox.' });
        }
      }

      const { context } = FreePbxVoicemailService.getVoicemailConfig(settings);

      // Remove the message files on the PBX first, then reconcile the DB rows.
      const pbxResult = await FreePbxVoicemailService.deleteMailboxVoicemailsOnPbx(settings, { mailbox });
      const deleted = await VoicemailMessage.deleteByMailbox(scope, mailbox, context);

      return res.json({ success: true, data: { deleted, ...pbxResult } });
    } catch (err) {
      next(err);
    }
  }

  /** Clear stored voicemail last error so the UI stops showing it (e.g. after DB fix). */
  static async clearLastError(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.edit');
      const accountId = await resolveTargetAccountId(req);
      await AccountSettings.mergeFreepbxSettings(accountId, { voicemail_last_result: null });
      return res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Lightweight picker list of users in the active account that can receive voicemail emails.
   * Gated by voicemail.edit so the Email Notifications card can populate the recipient dropdown
   * without granting users.view.
   */
  static async listRecipientUsers(req, res, next) {
    try {
      await requirePermission(req, 'voicemail.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        return res.json({ success: true, data: [] });
      }

      const result = await dbQuery(
        `WITH explicit_memberships AS (
           SELECT m.user_id, m.role
           FROM user_account_memberships m
           WHERE m.account_id = $1
         ),
         fallback_memberships AS (
           SELECT u.id AS user_id, u.role
           FROM users u
           WHERE u.account_id = $1
             AND u.role IN ('account_owner', 'account_admin', 'user')
             AND NOT EXISTS (
               SELECT 1 FROM user_account_memberships m2 WHERE m2.user_id = u.id AND m2.account_id = $1
             )
         ),
         memberships AS (
           SELECT * FROM explicit_memberships
           UNION
           SELECT * FROM fallback_memberships
         )
         SELECT u.id,
                u.email,
                u.first_name,
                u.last_name,
                memberships.role
         FROM memberships
         JOIN users u ON u.id = memberships.user_id
         WHERE u.email IS NOT NULL
           AND u.email <> ''
           AND u.email NOT LIKE '%@portal-disabled.wisecall.invalid'
         ORDER BY
           CASE memberships.role
             WHEN 'account_owner' THEN 0
             WHEN 'account_admin' THEN 1
             ELSE 2
           END,
           COALESCE(NULLIF(u.first_name, ''), u.email) ASC`,
        [accountId]
      );

      return res.json({
        success: true,
        data: result.rows.map((r) => ({
          id: r.id,
          email: r.email,
          firstName: r.first_name || '',
          lastName: r.last_name || '',
          role: r.role,
        })),
      });
    } catch (err) {
      next(err);
    }
  }
}

