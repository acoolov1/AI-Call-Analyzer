import { Client } from 'ssh2';
import { logger } from '../../../utils/logger.js';
import { FreePbxSshService } from './freepbx-ssh.service.js';

const PIN_CACHE_TTL_MS = 60_000;
const PIN_CACHE = new Map();

function cacheKey(settings, extensionId) {
  const host = settings?.ssh_host || settings?.host || '';
  const user = settings?.ssh_username || '';
  const ext = String(extensionId || '').trim();
  return `${host}|${user}|${ext}`;
}

async function execWithTimeout(conn, command, timeoutMs = 15000) {
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        conn.end();
      } catch {}
      reject(new Error(`SSH command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    conn.exec(command, { pty: false }, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        return reject(err);
      }
      let stdout = '';
      let stderr = '';
      stream
        .on('close', (code) => {
          clearTimeout(timer);
          const out = (stdout || '').toString();
          const errText = (stderr || '').toString();
          if (code && code !== 0) {
            return reject(new Error(errText.trim() || out.trim() || `SSH command failed (code ${code})`));
          }
          resolve({ stdout: out, stderr: errText });
        })
        .on('data', (data) => {
          stdout += data.toString('utf-8');
        });
      stream.stderr.on('data', (data) => {
        stderr += data.toString('utf-8');
      });
    });
  });
}

function parseVoicemailPinFromConf(confText, extensionId) {
  const ext = String(extensionId || '').trim();
  if (!ext || !/^\d+$/.test(ext)) return '';

  const text = String(confText || '');
  let currentContext = null;
  let fallbackPin = '';

  for (const rawLine of text.split('\n')) {
    const line = String(rawLine || '').trim();
    if (!line) continue;
    if (line.startsWith(';')) continue;

    const section = line.match(/^\[([^\]]+)\]$/);
    if (section) {
      currentContext = String(section[1] || '').trim();
      continue;
    }

    if (!currentContext) continue;
    if (!line.startsWith(`${ext}=`)) continue;

    const rest = line.slice(`${ext}=`.length);
    const pin = String(rest.split(',')[0] || '').trim();
    if (!pin) continue;

    if (currentContext === 'default') return pin;
    if (!fallbackPin) fallbackPin = pin;
  }

  return fallbackPin;
}

export class FreepbxVoicemailPinService {
  static async fetchVoicemailPin(settings, extensionId) {
    const key = cacheKey(settings, extensionId);
    const cached = PIN_CACHE.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.pin || '';
    }

    const sshConfig = FreePbxSshService.getSshConfig(settings);
    const conn = new Client();
    try {
      await new Promise((resolve, reject) => {
        conn
          .on('ready', resolve)
          .on('error', reject)
          .connect({
            ...sshConfig,
            privateKey: sshConfig.privateKey,
          });
      });

      const cmd = 'cat /etc/asterisk/voicemail.conf 2>/dev/null';
      const { stdout } = await execWithTimeout(conn, cmd, 15000);
      const pin = parseVoicemailPinFromConf(stdout, extensionId);

      PIN_CACHE.set(key, { expiresAt: Date.now() + PIN_CACHE_TTL_MS, pin });
      return pin;
    } catch (err) {
      // Don’t leak remote specifics; just log and return empty.
      logger.warn({ error: err?.message, extensionId }, 'Failed to fetch voicemail PIN via SSH');
      return '';
    } finally {
      try {
        conn.end();
      } catch (e) {
        logger.warn({ error: e?.message }, 'Failed to close SSH connection cleanly');
      }
    }
  }
}

