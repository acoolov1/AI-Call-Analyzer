import { AsteriskServer } from '../servers/server.model.js';
import { execOnce } from '../connection/ssh.client.js';
import { isAsteriskDbConfigured } from '../db.js';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';

/**
 * Read-only server logs viewer for the server card. Discovers the logs Asterisk is CURRENTLY
 * writing (authoritatively, via `logger show channels`) plus a couple of fixed OS logs, with
 * live sizes. A per-log button then tails the latest output on demand. Everything is read-only
 * over the existing SSH channel; we always TAIL (never cat) because these files hit gigabytes.
 */

const ASTERISK_LOG_DIR = '/var/log/asterisk';
const LOGGER_CONF = '/etc/asterisk/logger.conf';
const SAFE_KEY = /^[A-Za-z0-9._-]+$/; // basenames only — no paths, no '..'

// Fixed non-Asterisk logs offered below the auto-discovered channels.
const OS_LOGS = {
  'fail2ban.log': { name: 'fail2ban.log', kind: 'os-file', path: '/var/log/fail2ban.log', note: 'ban/unban actions' },
  'asterisk-service': { name: 'asterisk (service journal)', kind: 'journal', unit: 'asterisk', note: 'service start/stop/crash' },
};

// Optional, opt-in "full debug" channel. Off by default (it's a firehose). Toggled from the UI.
const DEBUG_CHANNEL = 'wisecall-debug.log';
const DEBUG_LEVELS = 'notice,warning,error,verbose,debug';

// Default Logs-dot alert threshold: amber when /var/log/asterisk exceeds this. With our rotation
// defaults a healthy box tops out ~2-3 GB, so 5 GB only trips on a real blowup. Per-server
// override is stored in servers.log_alert_bytes (NULL = this default).
export const LOG_ALERT_DEFAULT_BYTES = 5 * 1024 * 1024 * 1024;

// Managed logrotate drop-in for the Asterisk logs (source-compiled Asterisk ships none, so logs
// grow unbounded). The SAME content/format is seeded by provisioning (security.sh, only when
// missing) and written by the UI here, so a freshly provisioned box and a UI-adjusted box converge. copytruncate means we
// don't depend on Asterisk's internal rotatestrategy and it works on apt + source installs alike.
// NOTE: the `fail2ban` channel is intentionally NOT listed here — provisioning already ships a
// dedicated /etc/logrotate.d/asterisk-fail2ban stanza for it, and listing a file in two stanzas
// makes logrotate error. This drop-in covers the logs that would otherwise grow unbounded.
const ROTATE_PATH = '/etc/logrotate.d/asterisk';
const ROTATE_DEFAULT_SIZE_MB = 100;
const ROTATE_DEFAULT_KEEP = 10;
const ROTATE_FILES = [
  `${ASTERISK_LOG_DIR}/messages.log`,
  `${ASTERISK_LOG_DIR}/${DEBUG_CHANNEL}`,
];

/**
 * Build the managed logrotate drop-in for the given size cap (MB), kept-copies count, and the
 * log-dir owner. `su <user> <user>` is required because /var/log/asterisk is owned by the
 * Asterisk run user (not root), so logrotate refuses to rotate it otherwise. `copytruncate`
 * keeps it version-agnostic (no dependency on Asterisk's internal rotatestrategy).
 */
function buildLogrotate(sizeMB, keep, user) {
  return [
    '# Managed by wisecall. Do not edit by hand (adjust via the server Logs section).',
    ROTATE_FILES.join('\n'),
    '{',
    `    size ${sizeMB}M`,
    `    rotate ${keep}`,
    '    missingok',
    '    notifempty',
    '    compress',
    '    delaycompress',
    '    copytruncate',
    `    su ${user} ${user}`,
    '}',
    '',
  ].join('\n');
}

/** Parse the managed logrotate drop-in into { present, managed, sizeMB, keep }. */
function parseLogrotate(block) {
  const text = String(block || '');
  if (!text.trim()) return { present: false, managed: false, sizeMB: ROTATE_DEFAULT_SIZE_MB, keep: ROTATE_DEFAULT_KEEP };
  const sizeM = text.match(/^\s*size\s+(\d+)\s*M/im);
  const rot = text.match(/^\s*rotate\s+(\d+)/im);
  return {
    present: true,
    managed: text.includes('Managed by wisecall'),
    sizeMB: sizeM ? Number(sizeM[1]) : null,
    keep: rot ? Number(rot[1]) : null,
  };
}

function sudoPrefix(server) {
  return (server.ssh_username || 'root') === 'root' ? '' : 'sudo -n ';
}

async function getServerWithSecrets(id) {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError('The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.');
  }
  const server = await AsteriskServer.getByIdWithSecrets(id);
  if (!server) throw new NotFoundError('Asterisk server');
  return server;
}

/** Parse `ls -lL --time-style=+%s` output into { basename: { sizeBytes, mtime } }. */
function parseLs(block) {
  const map = {};
  for (const line of String(block || '').split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t.length < 7 || line.startsWith('d') || line.startsWith('total')) continue;
    const sizeBytes = Number(t[4]);
    const mtime = Number(t[5]);
    const name = t.slice(6).join(' ');
    if (name && Number.isFinite(sizeBytes)) map[name] = { sizeBytes, mtime: Number.isFinite(mtime) ? mtime * 1000 : null };
  }
  return map;
}

/** Escape a string for safe use inside a RegExp. */
function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Match the rotated siblings of a log basename, the way logrotate names them:
 * `name.0`, `name.1`, `name.1.gz`, `name-20251202`, `name-20251202.gz`, `name.gz`.
 * Anchored so e.g. the `messages` channel never swallows `messages.log`.
 */
function archiveRegex(basename) {
  const b = escapeRe(basename);
  return new RegExp(`^${b}(\\.\\d+(\\.gz)?|-\\d{8}(\\.gz)?|\\.gz)$`);
}

/**
 * Given a live log basename and the dir's { name: { sizeBytes, mtime } } map, fold in its
 * rotated archives: returns live size, combined total, and the archive file list.
 */
function groupSizes(basename, sizes) {
  const live = sizes[basename];
  const re = archiveRegex(basename);
  const archives = [];
  for (const [name, info] of Object.entries(sizes)) {
    if (name === basename) continue;
    if (re.test(name)) archives.push({ name, sizeBytes: info.sizeBytes, mtime: info.mtime });
  }
  archives.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const liveBytes = live?.sizeBytes ?? null;
  const archiveBytes = archives.reduce((s, a) => s + (a.sizeBytes || 0), 0);
  const totalBytes = liveBytes === null && archives.length === 0 ? null : (liveBytes || 0) + archiveBytes;
  return { liveBytes, totalBytes, archives, mtime: live?.mtime ?? null };
}

/**
 * Parse the `[logfiles]` channels from logger.conf: `name => levels`. We use the config (not
 * `logger show channels`) because the CLI truncates long channel paths; the config has the
 * full names. `console` / `syslog*` are not on-disk files, so they're skipped.
 */
function parseLoggerConf(block) {
  const out = [];
  for (const raw of String(block || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('[')) continue;
    const m = line.match(/^([^=;\s]+)\s*=>\s*(.+)$/);
    if (!m) continue;
    const name = m[1].trim();
    if (name === 'console' || name.startsWith('syslog')) continue;
    const basename = name.split('/').pop();
    const levels = m[2].split(',').map((s) => s.trim()).filter(Boolean).join(', ');
    if (basename) out.push({ basename, levels });
  }
  return out;
}

export class AsteriskServerLogsController {
  /** GET /servers/:id/logs — the logs Asterisk is currently writing (+ sizes) and OS logs. */
  static async list(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const sudo = sudoPrefix(server);
      const cmd = [
        'echo ==CONF==',
        `${sudo}grep -vE '^[[:space:]]*;' ${LOGGER_CONF} 2>/dev/null`,
        'echo ==LS==',
        `${sudo}ls -lL --time-style=+%s ${ASTERISK_LOG_DIR}/ 2>/dev/null`,
        'echo ==DU==',
        `${sudo}du -sb ${ASTERISK_LOG_DIR} 2>/dev/null`,
        'echo ==F2B==',
        `${sudo}ls -lL --time-style=+%s /var/log/fail2ban.log* 2>/dev/null`,
        'echo ==ROT==',
        `${sudo}cat ${ROTATE_PATH} 2>/dev/null`,
      ].join('; ');
      const r = await execOnce(server, cmd, 20000);
      const out = String(r.stdout || '');
      const confBlock = (out.split('==CONF==')[1] || '').split('==LS==')[0];
      const lsBlock = (out.split('==LS==')[1] || '').split('==DU==')[0];
      const duBlock = (out.split('==DU==')[1] || '').split('==F2B==')[0];
      const f2bBlock = (out.split('==F2B==')[1] || '').split('==ROT==')[0];
      const rotBlock = out.split('==ROT==')[1] || '';

      const sizes = parseLs(lsBlock);
      const channels = parseLoggerConf(confBlock);

      // Total size of the Asterisk log dir (includes subdirs + archives).
      const logDirSizeBytes = Number(String(duBlock).trim().split(/\s+/)[0]) || null;

      // fail2ban.log sizes live outside the Asterisk dir; basename the full paths from the glob.
      const f2bRaw = parseLs(f2bBlock);
      const f2bSizes = {};
      for (const [name, info] of Object.entries(f2bRaw)) f2bSizes[name.split('/').pop()] = info;

      const logs = channels.map((c) => {
        const g = groupSizes(c.basename, sizes);
        return {
          key: c.basename,
          name: c.basename,
          kind: 'asterisk-file',
          levels: c.levels,
          liveBytes: g.liveBytes,
          totalBytes: g.totalBytes,
          archives: g.archives,
          mtime: g.mtime,
        };
      });

      // fail2ban.log (if present) — with its own rotation set.
      if (f2bSizes['fail2ban.log']) {
        const g = groupSizes('fail2ban.log', f2bSizes);
        logs.push({
          key: 'fail2ban.log',
          name: OS_LOGS['fail2ban.log'].name,
          kind: 'os-file',
          levels: OS_LOGS['fail2ban.log'].note,
          liveBytes: g.liveBytes,
          totalBytes: g.totalBytes,
          archives: g.archives,
          mtime: g.mtime,
        });
      }
      // asterisk service journal (no file size)
      logs.push({
        key: 'asterisk-service',
        name: OS_LOGS['asterisk-service'].name,
        kind: 'journal',
        levels: OS_LOGS['asterisk-service'].note,
        liveBytes: null,
        totalBytes: null,
        archives: [],
        mtime: null,
      });

      // Opt-in full-debug channel state (derived from the parsed logger.conf channels).
      const debugCh = channels.find((c) => c.basename === DEBUG_CHANNEL);
      const debug = { enabled: !!debugCh, levels: debugCh?.levels || DEBUG_LEVELS.split(',').join(', ') };

      // Managed logrotate policy.
      const rotation = parseLogrotate(rotBlock);

      // Logs-dot alert threshold (per-server override or app default).
      const alertBytes = server.log_alert_bytes != null ? Number(server.log_alert_bytes) : LOG_ALERT_DEFAULT_BYTES;

      res.json({ success: true, data: { logDir: ASTERISK_LOG_DIR, logDirSizeBytes, logs, debug, rotation, alertBytes } });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  /** POST /servers/:id/logs/debug { enabled } — toggle the opt-in full-debug channel (surgical). */
  static async setDebug(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const sudo = sudoPrefix(server);
      const enabled = req.body?.enabled === true || req.body?.enabled === 'true';

      let cmd;
      if (enabled) {
        // Idempotent: ensure [logfiles] exists, drop any existing debug line, insert exactly one.
        cmd = [
          `${sudo}grep -qE '^\\[logfiles\\]' ${LOGGER_CONF} || printf '\\n[logfiles]\\n' | ${sudo}tee -a ${LOGGER_CONF} >/dev/null`,
          `${sudo}sed -i '/^[[:space:]]*wisecall-debug\\.log[[:space:]]*=>/d' ${LOGGER_CONF}`,
          `${sudo}sed -i '/^\\[logfiles\\]/a ${DEBUG_CHANNEL} => ${DEBUG_LEVELS}' ${LOGGER_CONF}`,
          `${sudo}asterisk -rx "logger reload" >/dev/null 2>&1`,
          'echo OK',
        ].join(' && ');
      } else {
        // Remove the line, reload, then delete the (anchored) debug files it was writing.
        cmd = [
          `${sudo}sed -i '/^[[:space:]]*wisecall-debug\\.log[[:space:]]*=>/d' ${LOGGER_CONF}`,
          `${sudo}asterisk -rx "logger reload" >/dev/null 2>&1`,
          `${sudo}rm -f ${ASTERISK_LOG_DIR}/${DEBUG_CHANNEL}*`,
          'echo OK',
        ].join(' && ');
      }

      const r = await execOnce(server, cmd, 20000);
      if (!/\bOK\b/.test(String(r.stdout || ''))) {
        throw new BadRequestError(`Failed to update debug logging: ${r.stderr || r.stdout || `exit ${r.code}`}`);
      }
      res.json({ success: true, data: { enabled, levels: DEBUG_LEVELS.split(',').join(', ') } });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  /** PUT /servers/:id/logs/rotation { sizeMB, keep } — write the managed logrotate drop-in. */
  static async setRotation(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const sudo = sudoPrefix(server);
      const sizeMB = Math.round(Number(req.body?.sizeMB));
      const keep = Math.round(Number(req.body?.keep));
      if (!Number.isFinite(sizeMB) || sizeMB < 1 || sizeMB > 10000) throw new BadRequestError('sizeMB must be between 1 and 10000');
      if (!Number.isFinite(keep) || keep < 0 || keep > 100) throw new BadRequestError('keep must be between 0 and 100');

      // Detect the Asterisk log-dir owner for the required `su` line (falls back to `asterisk`).
      const owner = await execOnce(server, `stat -c %U ${ASTERISK_LOG_DIR} 2>/dev/null || echo asterisk`, 10000);
      const user = (String(owner.stdout || '').trim().split('\n').pop() || 'asterisk').replace(/[^A-Za-z0-9._-]/g, '') || 'asterisk';

      // Write via base64 to avoid any shell-quoting pitfalls; we fully own this managed file.
      const b64 = Buffer.from(buildLogrotate(sizeMB, keep, user), 'utf8').toString('base64');
      const cmd =
        `printf '%s' '${b64}' | base64 -d | ${sudo}tee ${ROTATE_PATH} >/dev/null && ` +
        `${sudo}chmod 644 ${ROTATE_PATH} && ${sudo}grep -q 'Managed by wisecall' ${ROTATE_PATH} && echo OK`;
      const r = await execOnce(server, cmd, 20000);
      if (!/\bOK\b/.test(String(r.stdout || ''))) {
        throw new BadRequestError(`Failed to write rotation config: ${r.stderr || r.stdout || `exit ${r.code}`}`);
      }
      res.json({ success: true, data: { present: true, managed: true, sizeMB, keep } });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  /** PUT /servers/:id/logs/alert { gb } — set the Logs-dot size alert threshold (wisecall DB pref). */
  static async setAlert(req, res, next) {
    try {
      await getServerWithSecrets(req.params.id); // existence + db-configured guard
      const gb = Number(req.body?.gb);
      if (!Number.isFinite(gb) || gb < 1 || gb > 500) throw new BadRequestError('gb must be between 1 and 500');
      const bytes = Math.round(gb * 1024 * 1024 * 1024);
      await AsteriskServer.setLogAlertBytes(req.params.id, bytes);
      res.json({ success: true, data: { alertBytes: bytes } });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  /** GET /servers/:id/logs/tail?key=... — last 200 lines of the given log (tail, never cat). */
  static async tail(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const key = String(req.query.key || '').trim();
      if (!key || !SAFE_KEY.test(key)) throw new BadRequestError('Invalid log key');

      let command;
      if (key === 'asterisk-service') {
        command = `${sudoPrefix(server)}journalctl -u asterisk -n 200 --no-pager 2>/dev/null`;
      } else if (OS_LOGS[key]?.kind === 'os-file') {
        command = `${sudoPrefix(server)}tail -n 200 ${OS_LOGS[key].path} 2>/dev/null`;
      } else {
        // Asterisk log file — basename only, resolved under the fixed log dir (no traversal).
        command = `${sudoPrefix(server)}tail -n 200 ${ASTERISK_LOG_DIR}/${key} 2>/dev/null`;
      }

      const r = await execOnce(server, command, 20000);
      res.json({ success: true, data: { key, output: String(r.stdout || '').replace(/\s+$/, '') } });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }
}
