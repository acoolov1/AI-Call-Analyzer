import { Client as SshClient } from 'ssh2';
import SftpClient from 'ssh2-sftp-client';
import multer from 'multer';
import path from 'path';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
// GraphQL is NOT used for recordings CRUD — FreePBX's GraphQL addRecording/updateRecording
// playback field is broken (returns "Internal server error"). All mutations use SSH/PHP instead.
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';

const SOUNDS_BASE = '/var/lib/asterisk/sounds';
const MAX_UPLOAD_SIZE = 20 * 1024 * 1024; // 20 MB
const ALLOWED_AUDIO_TYPES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/mp3']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_SIZE },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_AUDIO_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only WAV and MP3 audio files are allowed.'));
    }
  },
});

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
  if (!str) return '';
  return String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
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

async function uploadAndConvert(settings, fileBuffer, finalPath) {
  const tmpPath = `/tmp/_wisecall_upload_${Date.now()}.tmp`;
  const finalDir = path.posix.dirname(finalPath);

  const sshConfig = FreePbxSshService.getSshConfig(settings);
  const sftp = new SftpClient('rec-upload-convert');
  await sftp.connect(sshConfig);
  try {
    await sftp.mkdir(finalDir, true);
    await sftp.put(fileBuffer, tmpPath);
  } finally {
    await sftp.end().catch(() => {});
  }

  const conn = await sshConnect(settings);
  try {
    const cmd = `ffmpeg -y -i ${tmpPath} -ar 8000 -ac 1 -sample_fmt s16 ${finalPath} 2>&1`;
    const { code, stdout } = await sshExec(conn, cmd, 60000);
    if (code !== 0) {
      throw new Error(`Audio conversion failed: ${stdout.split('\n').slice(-3).join(' ')}`);
    }

    await sshExec(conn, `rm -f ${tmpPath}`, 5000);
    await sshExec(conn, `chown asterisk:asterisk ${finalPath} 2>/dev/null; chmod 664 ${finalPath} 2>/dev/null`, 5000);

    const { stdout: info } = await sshExec(conn, `soxi -r -c -b ${finalPath} 2>/dev/null`, 5000);
    logger.info({ finalPath, info: info.replace(/\n/g, ', ') }, 'Audio converted to Asterisk format');
  } finally {
    conn.end();
  }
}

function backgroundReload(settings) {
  sshConnect(settings).then(async (conn) => {
    try {
      await sshExec(conn, 'fwconsole reload 2>&1', 60000);
      logger.info('Background fwconsole reload completed');
    } catch (err) {
      logger.warn({ error: err.message }, 'Background fwconsole reload failed');
    } finally {
      conn.end();
    }
  }).catch((err) => {
    logger.warn({ error: err.message }, 'Background reload SSH connect failed');
  });
}

export class FreepbxRecordingsController {
  static async list(req, res, next) {
    try {
      await requirePermission(req, 'system_recordings.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        // getAllRecordingsList() exists in FreePBX 16+; FreePBX 15 only has getAllRecordings()
        const php = `
          \\$f = FreePBX::Create();
          if(method_exists(\\$f->Recordings, 'getAllRecordingsList')) {
            echo json_encode(\\$f->Recordings->getAllRecordingsList());
          } else {
            echo json_encode(\\$f->Recordings->getAllRecordings());
          }
        `;
        const raw = await phpExec(conn, php);
        let recordings = [];
        try { recordings = JSON.parse(raw); } catch {
          logger.warn({ raw }, 'Failed to parse recordings JSON');
        }

        res.set('Cache-Control', 'no-store');
        res.json({ data: { recordings } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static get createMiddleware() {
    return upload.single('file');
  }

  /**
   * Create a new system recording via SSH/PHP.
   * Accepts multipart/form-data with fields: name, description, and file (audio).
   * The audio file is uploaded via SFTP first, then the recording entry is created
   * via the PHP Recordings::addRecording() method (works on FreePBX 15+).
   * GraphQL addRecording is NOT used — its playback field is broken on many versions.
   */
  static async create(req, res, next) {
    try {
      await requirePermission(req, 'system_recordings.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const { name, description } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, error: 'Recording name is required.' });
      }
      if (!req.file) {
        return res.status(400).json({ success: false, error: 'An audio file is required when creating a new recording.' });
      }

      const safeName = String(name)
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .substring(0, 60);
      const uniqueName = `${safeName}_${Date.now()}`;
      const playback = `custom/${uniqueName}`;
      const remotePath = `${SOUNDS_BASE}/en/${playback}.wav`;
      const remoteDir = path.posix.dirname(remotePath);

      logger.info({ remotePath, size: req.file.size }, 'Uploading audio file for new recording');

      await uploadAndConvert(settings, req.file.buffer, remotePath);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::Create();
          \\$id = \\$f->Recordings->addRecording('${escapePhp(name)}', '${escapePhp(description || '')}', '${escapePhp(playback)}');
          echo json_encode(array('id' => \\$id));
        `;
        const raw = await phpExec(conn, php);
        const result = JSON.parse(raw);
        logger.info({ name, playback, id: result.id }, 'Created recording via PHP');

        res.json({ data: { success: true, id: result.id } });
        backgroundReload(settings);
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * Update an existing system recording via SSH/PHP.
   * Uses Recordings::updateRecording() which requires the existing files (playback) path.
   * We fetch the current recording to get its filename, then update name/description.
   */
  static async update(req, res, next) {
    try {
      await requirePermission(req, 'system_recordings.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const recordingId = req.params.recordingId;
      const safeId = Number(recordingId);
      if (!Number.isFinite(safeId) || safeId <= 0) {
        return res.status(400).json({ success: false, error: 'Invalid recording ID.' });
      }

      const { name, description } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, error: 'Recording name is required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::Create();
          \\$rec = \\$f->Recordings->getRecordingById(${safeId});
          if(!\\$rec) { echo json_encode(array('error' => 'Recording not found')); exit; }
          \\$files = \\$rec['filename'] ?: '';
          \\$f->Recordings->updateRecording(${safeId}, '${escapePhp(name)}', '${escapePhp(description || '')}', \\$files);
          echo json_encode(array('success' => true));
        `;
        const raw = await phpExec(conn, php);
        const result = JSON.parse(raw);
        if (result.error) {
          return res.status(404).json({ success: false, error: result.error });
        }
        logger.info({ recordingId: safeId }, 'Updated recording via PHP');

        res.json({ data: { success: true } });
        backgroundReload(settings);
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * Delete a system recording via SSH/PHP.
   * Uses Recordings::delRecording() (works on FreePBX 15+).
   */
  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'system_recordings.delete');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const recordingId = req.params.recordingId;
      const safeId = Number(recordingId);
      if (!Number.isFinite(safeId) || safeId <= 0) {
        return res.status(400).json({ success: false, error: 'Invalid recording ID.' });
      }

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::Create();
          \\$f->Recordings->delRecording(${safeId});
          echo json_encode(array('success' => true));
        `;
        await phpExec(conn, php);
        logger.info({ recordingId: safeId }, 'Deleted recording via PHP');

        res.json({ data: { success: true, deletedId: recordingId } });
        backgroundReload(settings);
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async _resolveRecordingPath(settings, recordingId) {
    const safeId = Number(recordingId);
    if (!Number.isFinite(safeId) || safeId <= 0) {
      throw Object.assign(new Error('Invalid recording ID'), { statusCode: 400 });
    }
    const conn = await sshConnect(settings);
    try {
      // getAllRecordingsList() exists in FreePBX 16+; FreePBX 15 only has getAllRecordings()
      const php = `
        \\$f = FreePBX::Create();
        \\$all = method_exists(\\$f->Recordings, 'getAllRecordingsList')
          ? \\$f->Recordings->getAllRecordingsList()
          : \\$f->Recordings->getAllRecordings();
        foreach(\\$all as \\$r) {
          if(strval(\\$r['id']) === '${safeId}') {
            echo json_encode(\\$r);
            exit;
          }
        }
        echo json_encode(null);
      `;
      const raw = await phpExec(conn, php);
      const rec = JSON.parse(raw);
      const filename = rec?.filename;
      if (!filename) {
        throw Object.assign(new Error('Recording not found or has no associated file'), { statusCode: 404 });
      }
      const lang = rec?.fcode_lang || (Array.isArray(rec?.languages) && rec.languages[0]) || 'en';
      return { remotePath: `${SOUNDS_BASE}/${lang}/${filename}.wav`, filename, lang, rec };
    } finally {
      conn.end();
    }
  }

  static async audio(req, res, next) {
    try {
      await requirePermission(req, 'system_recordings.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const { remotePath } = await FreepbxRecordingsController._resolveRecordingPath(settings, req.params.recordingId);
      const safeId = Number(req.params.recordingId);

      logger.info({ recordingId: safeId, remotePath }, 'Streaming recording audio');

      const sshConfig = FreePbxSshService.getSshConfig(settings);
      const sftp = new SftpClient(`rec-audio-${safeId}`);
      await sftp.connect(sshConfig);

      try {
        const stat = await sftp.stat(remotePath);
        const totalSize = Number(stat?.size || 0);
        if (!totalSize) {
          await sftp.end().catch(() => {});
          return res.status(404).json({ error: 'Audio file not found on server' });
        }

        const rangeHeader = req.headers.range;
        let start = 0;
        let end = totalSize - 1;
        let statusCode = 200;

        if (rangeHeader) {
          const m = String(rangeHeader).match(/^bytes=(\d*)-(\d*)$/);
          if (m) {
            if (m[1]) start = parseInt(m[1], 10);
            if (m[2]) end = parseInt(m[2], 10);
            if (start >= totalSize || start > end) {
              res.setHeader('Content-Range', `bytes */${totalSize}`);
              await sftp.end().catch(() => {});
              return res.status(416).end();
            }
            end = Math.min(end, totalSize - 1);
            statusCode = 206;
          }
        }

        const chunkSize = end - start + 1;
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', String(chunkSize));
        res.setHeader('Content-Disposition', `inline; filename="recording-${safeId}.wav"`);

        if (statusCode === 206) {
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        }
        res.status(statusCode);

        const streamOpts = statusCode === 206 ? { start, end } : undefined;
        const stream = sftp.createReadStream(remotePath, streamOpts);

        const cleanup = async () => {
          try { await sftp.end(); } catch {}
        };

        stream.on('close', cleanup);
        stream.on('end', cleanup);
        stream.on('error', (err) => {
          cleanup();
          if (!res.headersSent) next(err);
        });

        res.on('close', () => {
          try { stream.destroy(); } catch {}
        });

        stream.pipe(res);
      } catch (err) {
        await sftp.end().catch(() => {});
        throw err;
      }
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  }

  static get uploadMiddleware() {
    return upload.single('file');
  }

  static async uploadAudio(req, res, next) {
    try {
      await requirePermission(req, 'system_recordings.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const recordingId = req.params.recordingId;

      if (!req.file) {
        return res.status(400).json({ success: false, error: 'No audio file provided.' });
      }

      const { remotePath, filename } = await FreepbxRecordingsController._resolveRecordingPath(settings, recordingId);

      logger.info({ recordingId, remotePath, size: req.file.size }, 'Uploading recording audio');

      await uploadAndConvert(settings, req.file.buffer, remotePath);

      logger.info({ recordingId, filename }, 'Recording audio uploaded and converted');
      res.json({ data: { success: true, filename, remotePath } });
      backgroundReload(settings);
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  static async deleteAudio(req, res, next) {
    try {
      await requirePermission(req, 'system_recordings.delete');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const recordingId = req.params.recordingId;

      const { remotePath, filename } = await FreepbxRecordingsController._resolveRecordingPath(settings, recordingId);

      logger.info({ recordingId, remotePath }, 'Deleting recording audio file');

      const sshConfig = FreePbxSshService.getSshConfig(settings);
      const sftp = new SftpClient(`rec-del-${recordingId}`);
      await sftp.connect(sshConfig);

      try {
        const exists = await sftp.exists(remotePath);
        if (!exists) {
          await sftp.end().catch(() => {});
          return res.status(404).json({ success: false, error: 'Audio file not found on server.' });
        }
        await sftp.delete(remotePath);
      } finally {
        await sftp.end().catch(() => {});
      }

      logger.info({ recordingId, filename }, 'Recording audio deleted successfully');
      res.json({ data: { success: true, deletedFile: remotePath } });
      backgroundReload(settings);
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }
}
