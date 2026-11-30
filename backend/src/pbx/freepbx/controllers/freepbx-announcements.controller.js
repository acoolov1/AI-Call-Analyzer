import { Client as SshClient } from 'ssh2';
import { FreepbxGraphqlService } from '../services/freepbx-graphql.service.js';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';

function requireSshCreds(settings) {
  if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
    return { ok: false, error: 'SSH credentials are required. Configure them in FreePBX Integration settings.' };
  }
  return { ok: true };
}

function sshConnect(settings) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    const config = FreePbxSshService.getSshConfig(settings);
    conn.on('ready', () => resolve(conn));
    conn.on('error', reject);
    conn.connect(config);
  });
}

function sshExec(conn, command, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SSH command timed out')), timeoutMs);
    conn.exec(command, (err, stream) => {
      if (err) { clearTimeout(timer); return reject(err); }
      let stdout = '';
      let stderr = '';
      stream.on('data', (d) => { stdout += d.toString(); });
      stream.stderr.on('data', (d) => { stderr += d.toString(); });
      stream.on('close', (code) => {
        clearTimeout(timer);
        resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code });
      });
    });
  });
}

function escapePhp(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function phpExec(conn, phpCode) {
  const escaped = phpCode.replace(/"/g, '\\"');
  const result = await sshExec(conn, `php -r "require '/etc/freepbx.conf'; ${escaped}"`, 30000);
  if (result.code !== 0) {
    const errMsg = result.stderr || result.stdout || 'PHP execution failed';
    throw new Error(errMsg);
  }
  return result.stdout;
}

export class FreepbxAnnouncementsController {
  static async list(req, res, next) {
    try {
      await requirePermission(req, 'announcements.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireSshCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$rows = \\$f->Announcement->getAnnouncements();
          \\$out = array();
          foreach (\\$rows as \\$r) {
            \\$out[] = array(
              'announcement_id' => (int)\\$r['announcement_id'],
              'description'     => isset(\\$r['description']) ? \\$r['description'] : '',
              'recording_id'    => !empty(\\$r['recording_id']) ? (int)\\$r['recording_id'] : null,
              'allow_skip'      => (bool)\\$r['allow_skip'],
              'return_ivr'      => (bool)\\$r['return_ivr'],
              'noanswer'        => (bool)\\$r['noanswer'],
              'repeat_msg'      => \\$r['repeat_msg'] !== '' ? (int)\\$r['repeat_msg'] : 0,
              'post_dest'       => isset(\\$r['post_dest']) ? \\$r['post_dest'] : '',
            );
          }
          echo json_encode(array('announcements' => \\$out));
        `;
        const raw = await phpExec(conn, php);
        const parsed = JSON.parse(raw);

        const announcements = (parsed.announcements || []).map((a) => ({
          announcementId: a.announcement_id,
          description: a.description,
          allowSkip: a.allow_skip,
          returnIvr: a.return_ivr,
          noanswer: a.noanswer,
          repeatMsg: a.repeat_msg,
          recordingId: a.recording_id,
          postDest: a.post_dest,
        }));

        res.json({ data: { totalCount: announcements.length, announcements } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'announcements.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireSshCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const { description, recording_id, allow_skip, return_ivr, noanswer, repeat_msg, post_dest } = req.body;
      if (!description) {
        return res.status(400).json({ success: false, error: 'Description is required.' });
      }
      if (!post_dest) {
        return res.status(400).json({ success: false, error: 'Post destination is required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$id = \\$f->Announcement->addAnnouncement(
            '${escapePhp(description)}',
            ${recording_id != null ? Number(recording_id) : 'null'},
            ${allow_skip ? 'true' : 'false'},
            '${escapePhp(post_dest)}',
            ${return_ivr ? 'true' : 'false'},
            ${noanswer ? 'true' : 'false'},
            ${Number(repeat_msg) || 0}
          );
          echo json_encode(array('id' => \\$id));
        `;
        const raw = await phpExec(conn, php);
        const result = JSON.parse(raw);
        logger.info({ id: result.id, description }, 'Created announcement via PHP');
        res.json({ data: { success: true, id: String(result.id) } });
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ error: reloadErr.message }, 'Announcement created but config reload failed');
      }
    } catch (error) {
      next(error);
    }
  }

  static async update(req, res, next) {
    try {
      await requirePermission(req, 'announcements.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireSshCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const announcementId = Number(req.params.announcementId);
      if (!announcementId || isNaN(announcementId)) {
        return res.status(400).json({ success: false, error: 'Valid announcement ID is required.' });
      }

      const { description, recording_id, allow_skip, return_ivr, noanswer, repeat_msg, post_dest } = req.body;
      if (!description) return res.status(400).json({ success: false, error: 'Description is required.' });
      if (!post_dest) return res.status(400).json({ success: false, error: 'Post destination is required.' });

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$existing = \\$f->Announcement->getAnnouncementByID(${announcementId});
          if (!\\$existing) { echo json_encode(array('error' => 'Announcement not found')); exit; }
          \\$f->Announcement->editAnnouncement(
            ${announcementId},
            '${escapePhp(description)}',
            ${recording_id != null ? Number(recording_id) : 'null'},
            ${allow_skip ? 'true' : 'false'},
            '${escapePhp(post_dest)}',
            ${return_ivr ? 'true' : 'false'},
            ${noanswer ? 'true' : 'false'},
            ${Number(repeat_msg) || 0}
          );
          echo json_encode(array('ok' => true));
        `;
        const raw = await phpExec(conn, php);
        const result = JSON.parse(raw);
        if (result.error) {
          return res.status(404).json({ success: false, error: result.error });
        }
        logger.info({ announcementId }, 'Updated announcement via PHP');
        res.json({ data: { success: true, id: String(announcementId) } });
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ announcementId, error: reloadErr.message }, 'Announcement updated but config reload failed');
      }
    } catch (error) {
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'announcements.delete');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireSshCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const announcementId = Number(req.params.announcementId);
      if (!announcementId || isNaN(announcementId)) {
        return res.status(400).json({ success: false, error: 'Valid announcement ID is required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$f->Announcement->deleteAnnouncement(${announcementId});
          echo json_encode(array('deleted' => true));
        `;
        await phpExec(conn, php);
        logger.info({ announcementId }, 'Deleted announcement via PHP');
        res.json({ data: { success: true, deletedId: String(announcementId) } });
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ announcementId, error: reloadErr.message }, 'Announcement removed but config reload failed');
      }
    } catch (error) {
      next(error);
    }
  }
}
