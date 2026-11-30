import { Client as SshClient } from 'ssh2';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { FreepbxGraphqlService } from '../services/freepbx-graphql.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';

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

function sshConnect(settings) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    const config = FreePbxSshService.getSshConfig(settings);
    conn.on('ready', () => resolve(conn));
    conn.on('error', reject);
    conn.connect(config);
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

function buildPhpEntries(ivrId, entries) {
  const items = (entries || []).map(e =>
    `['ivr_id' => ${Number(ivrId)}, 'selection' => '${escapePhp(e.selection)}', 'dest' => '${escapePhp(e.dest)}', 'ivr_ret' => ${e.ivrRet ? 1 : 0}]`
  );
  return `[${items.join(', ')}]`;
}

function toBool(value) {
  return value === '1' || value === 1 || value === true || value === 'yes';
}

function toInt(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function mapIvrDetails(d) {
  return {
    id: String(d.id),
    name: d.name || '',
    description: d.description || '',
    announcement: toInt(d.announcement, 0),
    directdial: d.directdial || '',
    invalidLoops: toInt(d.invalid_loops, 3),
    invalidRetryRecording: toInt(d.invalid_retry_recording, 0),
    invalidDestination: d.invalid_destination || '',
    invalidRecording: toInt(d.invalid_recording, 0),
    timeoutTime: toInt(d.timeout_time, 10),
    timeoutRecording: toInt(d.timeout_recording, 0),
    timeoutRetryRecording: toInt(d.timeout_retry_recording, 0),
    timeoutDestination: d.timeout_destination || '',
    timeoutLoops: toInt(d.timeout_loops, 3),
    timeoutAppendAnnounce: toBool(d.timeout_append_announce),
    invalidAppendAnnounce: toBool(d.invalid_append_announce),
    timeoutIvrRet: toBool(d.timeout_ivr_ret),
    invalidIvrRet: toBool(d.invalid_ivr_ret),
    entries: (d.entries || []).map(e => ({
      selection: e.selection || '',
      dest: e.dest || '',
      ivrRet: toBool(e.ivr_ret),
    })),
  };
}

export class FreepbxIvrController {
  static async list(req, res, next) {
    try {
      await requirePermission(req, 'ivr.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$details = \\$f->Ivr->getDetails();
          \\$allEntries = \\$f->Ivr->getAllEntries();
          \\$result = [];
          foreach(\\$details as \\$d) {
            \\$id = \\$d['id'];
            \\$d['entries'] = isset(\\$allEntries[\\$id]) ? \\$allEntries[\\$id] : [];
            \\$result[] = \\$d;
          }
          echo json_encode(\\$result);
        `;
        const raw = await phpExec(conn, php);
        let ivrs = [];
        try { ivrs = JSON.parse(raw); } catch {
          logger.warn({ raw }, 'Failed to parse IVR list JSON');
        }

        const mapped = ivrs.map(mapIvrDetails);

        res.json({ data: { ivrs: mapped } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async get(req, res, next) {
    try {
      await requirePermission(req, 'ivr.view');
      const accountId = await resolveTargetAccountId(req);
      const { ivrId } = req.params;
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$d = \\$f->Ivr->getDetails(${Number(ivrId)});
          \\$allEntries = \\$f->Ivr->getAllEntries();
          \\$d['entries'] = isset(\\$allEntries[${Number(ivrId)}]) ? \\$allEntries[${Number(ivrId)}] : [];
          echo json_encode(\\$d);
        `;
        const raw = await phpExec(conn, php);
        let ivr;
        try { ivr = JSON.parse(raw); } catch {
          return res.status(404).json({ success: false, error: 'IVR not found.' });
        }

        res.json({ data: mapIvrDetails(ivr) });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'ivr.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const {
        name, description, announcement, directdial,
        invalidLoops, invalidRetryRecording, invalidDestination, invalidRecording,
        timeoutTime, timeoutRecording, timeoutRetryRecording, timeoutDestination, timeoutLoops,
        timeoutAppendAnnounce, invalidAppendAnnounce, timeoutIvrRet, invalidIvrRet,
        entries,
      } = req.body;

      if (!name) {
        return res.status(400).json({ success: false, error: 'IVR name is required.' });
      }

      const entryItems = (entries || []).map(e =>
        `['ivr_id' => \\$id, 'selection' => '${escapePhp(e.selection)}', 'dest' => '${escapePhp(e.dest)}', 'ivr_ret' => ${e.ivrRet ? 1 : 0}]`
      );
      const phpEntries = `[${entryItems.join(', ')}]`;

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$id = \\$f->Ivr->saveDetails([
            'name' => '${escapePhp(name)}',
            'description' => '${escapePhp(description || '')}',
            'announcement' => ${Number(announcement || 0)},
            'directdial' => '${escapePhp(directdial || 'ext-local')}',
            'invalid_loops' => ${Number(invalidLoops ?? 3)},
            'invalid_retry_recording' => ${toInt(invalidRetryRecording, 0)},
            'invalid_destination' => '${escapePhp(invalidDestination || '')}',
            'invalid_recording' => ${toInt(invalidRecording, 0)},
            'timeout_time' => ${Number(timeoutTime ?? 10)},
            'timeout_recording' => ${toInt(timeoutRecording, 0)},
            'timeout_retry_recording' => ${toInt(timeoutRetryRecording, 0)},
            'timeout_destination' => '${escapePhp(timeoutDestination || '')}',
            'timeout_loops' => ${Number(timeoutLoops ?? 3)},
            'timeout_append_announce' => ${timeoutAppendAnnounce ? 1 : 0},
            'invalid_append_announce' => ${invalidAppendAnnounce ? 1 : 0},
            'timeout_ivr_ret' => ${timeoutIvrRet ? 1 : 0},
            'invalid_ivr_ret' => ${invalidIvrRet ? 1 : 0},
          ]);
          if(\\$id && count(${phpEntries}) > 0) {
            \\$f->Ivr->saveEntry(\\$id, ${phpEntries});
          }
          echo json_encode(['id' => \\$id]);
        `;
        const raw = await phpExec(conn, php);
        let result;
        try { result = JSON.parse(raw); } catch {
          throw new Error('Failed to parse create response');
        }

        res.json({ data: { success: true, id: String(result.id) } });
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ error: reloadErr.message }, 'IVR created but config reload failed');
      }
    } catch (error) {
      next(error);
    }
  }

  static async update(req, res, next) {
    try {
      await requirePermission(req, 'ivr.edit');
      const accountId = await resolveTargetAccountId(req);
      const { ivrId } = req.params;
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const {
        name, description, announcement, directdial,
        invalidLoops, invalidRetryRecording, invalidDestination, invalidRecording,
        timeoutTime, timeoutRecording, timeoutRetryRecording, timeoutDestination, timeoutLoops,
        timeoutAppendAnnounce, invalidAppendAnnounce, timeoutIvrRet, invalidIvrRet,
        entries,
      } = req.body;

      if (!name) {
        return res.status(400).json({ success: false, error: 'IVR name is required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$f->Ivr->saveDetails([
            'id' => ${Number(ivrId)},
            'name' => '${escapePhp(name)}',
            'description' => '${escapePhp(description || '')}',
            'announcement' => ${Number(announcement || 0)},
            'directdial' => '${escapePhp(directdial || 'ext-local')}',
            'invalid_loops' => ${Number(invalidLoops ?? 3)},
            'invalid_retry_recording' => ${toInt(invalidRetryRecording, 0)},
            'invalid_destination' => '${escapePhp(invalidDestination || '')}',
            'invalid_recording' => ${toInt(invalidRecording, 0)},
            'timeout_time' => ${Number(timeoutTime ?? 10)},
            'timeout_recording' => ${toInt(timeoutRecording, 0)},
            'timeout_retry_recording' => ${toInt(timeoutRetryRecording, 0)},
            'timeout_destination' => '${escapePhp(timeoutDestination || '')}',
            'timeout_loops' => ${Number(timeoutLoops ?? 3)},
            'timeout_append_announce' => ${timeoutAppendAnnounce ? 1 : 0},
            'invalid_append_announce' => ${invalidAppendAnnounce ? 1 : 0},
            'timeout_ivr_ret' => ${timeoutIvrRet ? 1 : 0},
            'invalid_ivr_ret' => ${invalidIvrRet ? 1 : 0},
          ]);
          \\$f->Ivr->saveEntry(${Number(ivrId)}, ${buildPhpEntries(ivrId, entries || [])});
          echo json_encode(['ok' => true]);
        `;
        await phpExec(conn, php);
        res.json({ data: { success: true, id: ivrId } });
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ ivrId, error: reloadErr.message }, 'IVR updated but config reload failed');
      }
    } catch (error) {
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'ivr.delete');
      const accountId = await resolveTargetAccountId(req);
      const { ivrId } = req.params;
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$f->Ivr->delete(${Number(ivrId)});
          echo json_encode(['success' => true]);
        `;
        await phpExec(conn, php);
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ ivrId, error: reloadErr.message }, 'IVR deleted but config reload failed');
      }

      res.json({ data: { success: true, deletedId: ivrId } });
    } catch (error) {
      next(error);
    }
  }
}
