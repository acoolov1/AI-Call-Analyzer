import { Client as SshClient } from 'ssh2';
import SftpClient from 'ssh2-sftp-client';
import multer from 'multer';
import path from 'path';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';

const MOH_BASE = '/var/lib/asterisk/moh';
const MAX_UPLOAD_SIZE = 20 * 1024 * 1024; // 20 MB
const ALLOWED_AUDIO_TYPES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/mp3']);
const ALLOWED_AUDIO_EXTENSIONS = new Set(['.wav', '.mp3']);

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
      if (err) {
        clearTimeout(timer);
        return reject(err);
      }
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

function shellEscape(value) {
  return `'${String(value ?? '').replace(/'/g, `'\"'\"'`)}'`;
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

function parseCategoryId(categoryId) {
  const safeId = Number(categoryId);
  if (!Number.isFinite(safeId) || safeId <= 0) {
    throw Object.assign(new Error('Invalid category ID.'), { statusCode: 400 });
  }
  return safeId;
}

function isSupportedAudioFile(fileName) {
  const ext = path.posix.extname(String(fileName || '')).toLowerCase();
  return ALLOWED_AUDIO_EXTENSIONS.has(ext);
}

function inferExtensionFromUpload(file) {
  const originalExt = path.posix.extname(String(file?.originalname || '')).toLowerCase();
  if (ALLOWED_AUDIO_EXTENSIONS.has(originalExt)) {
    return originalExt;
  }
  if (file?.mimetype === 'audio/mpeg' || file?.mimetype === 'audio/mp3') {
    return '.mp3';
  }
  return '.wav';
}

function sanitizeAudioFilename(file) {
  const originalName = String(file?.originalname || 'audio');
  const base = path.posix.basename(originalName, path.posix.extname(originalName))
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_\.]+|[_\.]+$/g, '')
    .substring(0, 80);
  // Convert uploads to a single Asterisk-safe format. This avoids browser-playable
  // WAV variants like 24 kHz PCM that FreePBX/Asterisk won't use for MOH playback.
  return `${base || `audio_${Date.now()}`}.wav`;
}

function contentTypeForFile(fileName) {
  return path.posix.extname(String(fileName || '')).toLowerCase() === '.mp3'
    ? 'audio/mpeg'
    : 'audio/wav';
}

function getMohCategoryDir(categoryName) {
  const normalized = String(categoryName || '').trim();
  // FreePBX/Asterisk treats the built-in "default" MOH class specially:
  // its audio lives directly under /var/lib/asterisk/moh rather than
  // /var/lib/asterisk/moh/default like custom file-based categories.
  return normalized === 'default'
    ? MOH_BASE
    : path.posix.join(MOH_BASE, normalized);
}

function getMohPlaybackOrder(type, random) {
  if (String(type || 'files') !== 'files') {
    return 'Custom application';
  }
  return random ? 'Random' : 'Alphabetical (A-Z)';
}

async function uploadTranscodedMohAudio(settings, file, remoteDir, finalFileName) {
  const originalExt = inferExtensionFromUpload(file) || '.tmp';
  const tempFileName = `.tmp-moh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${originalExt}`;
  const tempPath = path.posix.join(remoteDir, tempFileName);
  const finalPath = path.posix.join(remoteDir, finalFileName);
  const sshConfig = FreePbxSshService.getSshConfig(settings);

  const sftp = new SftpClient(`moh-stage-${finalFileName}`);
  await sftp.connect(sshConfig);
  try {
    const exists = await sftp.exists(finalPath);
    if (exists) {
      throw new Error(`A file named "${finalFileName}" already exists in this category.`);
    }
    await sftp.mkdir(remoteDir, true);
    await sftp.put(file.buffer, tempPath);
  } finally {
    await sftp.end().catch(() => {});
  }

  const conn = await sshConnect(settings);
  try {
    const script = [
      `ffmpeg -y -i ${shellEscape(tempPath)} -ar 8000 -ac 1 -c:a pcm_s16le ${shellEscape(finalPath)} 2>&1`,
      'status=$?',
      `rm -f ${shellEscape(tempPath)}`,
      'if [ "$status" -ne 0 ]; then exit "$status"; fi',
      `chown asterisk:asterisk ${shellEscape(finalPath)} >/dev/null 2>&1 || true`,
      `chmod 664 ${shellEscape(finalPath)} >/dev/null 2>&1 || true`,
    ].join('; ');

    const result = await sshExec(conn, `bash -lc ${shellEscape(script)}`, 120000);
    if (result.code !== 0) {
      throw new Error(result.stderr || result.stdout || 'Failed to transcode MOH audio');
    }
  } catch (error) {
    const cleanup = new SftpClient(`moh-cleanup-${finalFileName}`);
    try {
      await cleanup.connect(sshConfig);
      const exists = await cleanup.exists(tempPath);
      if (exists) await cleanup.delete(tempPath);
    } catch {}
    finally {
      await cleanup.end().catch(() => {});
    }
    throw error;
  } finally {
    conn.end();
  }

  return { fileName: finalFileName, remotePath: finalPath };
}

export class FreepbxMohController {
  static get createMiddleware() {
    return upload.single('file');
  }

  static get uploadMiddleware() {
    return upload.single('file');
  }

  static async _getCategory(settings, categoryId) {
    const safeId = parseCategoryId(categoryId);
    const conn = await sshConnect(settings);
    try {
      const php = `
        \\$f = FreePBX::create();
        \\$cat = \\$f->Music->getCategoryByID(${safeId});
        echo json_encode(\\$cat ?: null);
      `;
      const raw = await phpExec(conn, php);
      const category = JSON.parse(raw);
      if (!category?.category) {
        throw Object.assign(new Error('Music on hold category not found.'), { statusCode: 404 });
      }
      return {
        id: String(category.id ?? safeId),
        category: String(category.category),
        type: category.type || 'files',
        random: category.random === '1' || category.random === 1 || category.random === true,
        isDefault: String(category.category) === 'default',
        directory: getMohCategoryDir(category.category),
        playbackOrder: getMohPlaybackOrder(category.type || 'files', category.random === '1' || category.random === 1 || category.random === true),
      };
    } finally {
      conn.end();
    }
  }

  static async _resolveAudioTarget(settings, categoryId, requestedFileName) {
    const fileName = String(requestedFileName || '').trim();
    if (!fileName) {
      throw Object.assign(new Error('Audio file name is required.'), { statusCode: 400 });
    }
    const safeFileName = path.posix.basename(fileName);
    if (safeFileName !== fileName || !isSupportedAudioFile(safeFileName)) {
      throw Object.assign(new Error('Invalid audio file name.'), { statusCode: 400 });
    }

    const category = await FreepbxMohController._getCategory(settings, categoryId);
    const remoteDir = getMohCategoryDir(category.category);
    const remotePath = path.posix.join(remoteDir, safeFileName);
    return { category, fileName: safeFileName, remoteDir, remotePath };
  }

  static async list(req, res, next) {
    try {
      await requirePermission(req, 'music_on_hold.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$cats = \\$f->Music->getCategories();
          \\$result = [];
          foreach(\\$cats as \\$c) {
            \\$path = \\$c['category'] === 'default'
              ? '/var/lib/asterisk/moh'
              : '/var/lib/asterisk/moh/' . \\$c['category'];
            \\$files = [];
            if(is_dir(\\$path)) {
              foreach(glob(\\$path . '/*.*') as \\$file) {
                if(is_file(\\$file)) {
                  \\$files[] = basename(\\$file);
                }
              }
            }
            \\$c['files'] = \\$files;
            \\$result[] = \\$c;
          }
          echo json_encode(\\$result);
        `;
        const raw = await phpExec(conn, php);
        let categories = [];
        try {
          categories = JSON.parse(raw);
        } catch {
          logger.warn({ raw }, 'Failed to parse MOH categories JSON');
        }

        const mapped = categories.map((c) => ({
          id: String(c.id ?? c.category),
          category: c.category || '',
          type: c.type || 'files',
          random: c.random === '1' || c.random === 1 || c.random === true,
          isDefault: String(c.category || '') === 'default',
          directory: getMohCategoryDir(c.category || ''),
          playbackOrder: getMohPlaybackOrder(c.type || 'files', c.random === '1' || c.random === 1 || c.random === true),
          files: Array.isArray(c.files) ? c.files.filter(isSupportedAudioFile).sort((a, b) => a.localeCompare(b)) : [],
        }));

        res.set('Cache-Control', 'no-store');
        res.json({ data: { categories: mapped } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'music_on_hold.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const { name, type } = req.body;
      const categoryType = type || 'files';

      if (!name) {
        return res.status(400).json({ success: false, error: 'Category name is required.' });
      }
      if (req.file && categoryType !== 'files') {
        return res.status(400).json({ success: false, error: 'Audio files can only be uploaded to file-based categories.' });
      }

      const conn = await sshConnect(settings);
      let result;
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$f->Music->addCategory('${escapePhp(name)}', '${escapePhp(categoryType)}');
          \\$cat = \\$f->Music->getCategoryByName('${escapePhp(name)}');
          echo json_encode(\\$cat);
        `;
        const raw = await phpExec(conn, php);
        try {
          result = JSON.parse(raw);
        } catch {
          throw new Error('Failed to parse create response');
        }
      } finally {
        conn.end();
      }

      let uploadedFile = null;
      let uploadError = null;

      if (req.file && result?.category) {
        const fileName = sanitizeAudioFilename(req.file);
        const remoteDir = getMohCategoryDir(result.category);
        try {
          const uploaded = await uploadTranscodedMohAudio(settings, req.file, remoteDir, fileName);
          uploadedFile = uploaded.fileName;
        } catch (err) {
          uploadError = err instanceof Error ? err.message : 'Audio upload failed.';
          logger.warn({ error: uploadError, category: result.category }, 'MOH category created but initial audio upload failed');
        }
      }

      res.json({ data: { success: true, category: result, uploadedFile, uploadError } });
      backgroundReload(settings);
    } catch (error) {
      next(error);
    }
  }

  static async update(req, res, next) {
    try {
      await requirePermission(req, 'music_on_hold.edit');
      const accountId = await resolveTargetAccountId(req);
      const { categoryId } = req.params;
      const safeId = parseCategoryId(categoryId);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const { type, random } = req.body;
      const categoryType = type || 'files';
      const randomFlag = random ? 1 : 0;

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$f->Music->updateCategoryByID(${safeId}, '${escapePhp(categoryType)}', ${randomFlag});
          \\$cat = \\$f->Music->getCategoryByID(${safeId});
          echo json_encode(\\$cat);
        `;
        const raw = await phpExec(conn, php);
        let result;
        try {
          result = JSON.parse(raw);
        } catch {
          throw new Error('Failed to parse update response');
        }

        res.json({ data: { success: true, category: result } });
      } finally {
        conn.end();
      }

      backgroundReload(settings);
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ success: false, error: error.message });
      }
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'music_on_hold.delete');
      const accountId = await resolveTargetAccountId(req);
      const { categoryId } = req.params;
      const safeId = parseCategoryId(categoryId);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$f = FreePBX::create();
          \\$f->Music->deleteCategory(${safeId});
          echo json_encode(['success' => true]);
        `;
        await phpExec(conn, php);
      } finally {
        conn.end();
      }

      res.json({ data: { success: true, deletedId: categoryId } });
      backgroundReload(settings);
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ success: false, error: error.message });
      }
      next(error);
    }
  }

  static async audio(req, res, next) {
    try {
      await requirePermission(req, 'music_on_hold.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const { remotePath, fileName } = await FreepbxMohController._resolveAudioTarget(
        settings,
        req.params.categoryId,
        req.query.file
      );

      const sshConfig = FreePbxSshService.getSshConfig(settings);
      const sftp = new SftpClient(`moh-audio-${req.params.categoryId}-${fileName}`);
      await sftp.connect(sshConfig);

      try {
        const stat = await sftp.stat(remotePath);
        const totalSize = Number(stat?.size || 0);
        if (!totalSize) {
          await sftp.end().catch(() => {});
          return res.status(404).json({ error: 'Audio file not found on server.' });
        }

        const rangeHeader = req.headers.range;
        let start = 0;
        let end = totalSize - 1;
        let statusCode = 200;

        if (rangeHeader) {
          const match = String(rangeHeader).match(/^bytes=(\d*)-(\d*)$/);
          if (match) {
            if (match[1]) start = parseInt(match[1], 10);
            if (match[2]) end = parseInt(match[2], 10);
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
        res.setHeader('Content-Type', contentTypeForFile(fileName));
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', String(chunkSize));
        res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);

        if (statusCode === 206) {
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        }
        res.status(statusCode);

        const streamOpts = statusCode === 206 ? { start, end } : undefined;
        const stream = sftp.createReadStream(remotePath, streamOpts);

        const cleanup = async () => {
          try {
            await sftp.end();
          } catch {}
        };

        stream.on('close', cleanup);
        stream.on('end', cleanup);
        stream.on('error', (err) => {
          cleanup();
          if (!res.headersSent) next(err);
        });

        res.on('close', () => {
          try {
            stream.destroy();
          } catch {}
        });

        stream.pipe(res);
      } catch (err) {
        await sftp.end().catch(() => {});
        throw err;
      }
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      next(error);
    }
  }

  static async uploadAudio(req, res, next) {
    try {
      await requirePermission(req, 'music_on_hold.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const categoryId = req.params.categoryId;

      if (!req.file) {
        return res.status(400).json({ success: false, error: 'No audio file provided.' });
      }

      const category = await FreepbxMohController._getCategory(settings, categoryId);
      if (category.type !== 'files') {
        return res.status(400).json({ success: false, error: 'Only file-based categories can accept uploaded audio.' });
      }

      const fileName = sanitizeAudioFilename(req.file);
      const remoteDir = getMohCategoryDir(category.category);
      const { remotePath } = await uploadTranscodedMohAudio(settings, req.file, remoteDir, fileName);

      res.json({ data: { success: true, fileName, remotePath } });
      backgroundReload(settings);
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ success: false, error: error.message });
      }
      next(error);
    }
  }

  static async deleteAudio(req, res, next) {
    try {
      await requirePermission(req, 'music_on_hold.delete');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const { remotePath, fileName } = await FreepbxMohController._resolveAudioTarget(
        settings,
        req.params.categoryId,
        req.query.file
      );

      const sshConfig = FreePbxSshService.getSshConfig(settings);
      const sftp = new SftpClient(`moh-delete-${req.params.categoryId}-${fileName}`);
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

      res.json({ data: { success: true, deletedFile: fileName } });
      backgroundReload(settings);
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ success: false, error: error.message });
      }
      next(error);
    }
  }
}
