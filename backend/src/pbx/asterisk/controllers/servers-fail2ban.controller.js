import { AsteriskServer } from '../servers/server.model.js';
import { execOnce } from '../connection/ssh.client.js';
import { isAsteriskDbConfigured } from '../db.js';
import { config } from '../../../config/env.js';
import { BadRequestError, NotFoundError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { validateIpOrCidr, shellQuote } from '../../../utils/ufw.js';
import {
  ASTERISK_JAIL,
  OVERRIDE_PATH,
  F2B_LOG_PATH,
  parseJailStatus,
  parseIgnoreip,
  parseGetInt,
  validateBanSetting,
  buildJailOverride,
  buildWriteFileCommand,
} from '../../../utils/fail2ban.js';

/**
 * Per-box fail2ban control for the Asterisk fleet. Reads and edits the box's fail2ban state
 * over the SAME SSH channel used for provisioning/firewall — nothing extra is installed.
 *
 * Model (live-only, no DB): status + banned IPs + effective settings are READ from
 * `fail2ban-client` (authoritative). Operator edits (ban settings + extra trusted IPs) are
 * WRITTEN to a dedicated drop-in /etc/fail2ban/jail.d/wisecall-asterisk.local, which fail2ban
 * reads AFTER jail.local so it cleanly overrides the provisioning defaults.
 *
 * LOCKOUT SAFETY: the wisecall control IP + localhost are always forced into the jail's
 * ignoreip and can never be removed, so fail2ban can never ban the control plane.
 */

/** IPs fail2ban must always ignore (never bannable, never removable from the UI). */
function protectedIps() {
  const base = ['127.0.0.1/8', '::1'];
  const ip = config.asterisk.wisecallPublicIp;
  if (ip) base.push(ip);
  return base;
}

function isProtectedIp(ip) {
  const v = String(ip || '').trim();
  if (!v) return false;
  if (v === '::1' || v.startsWith('127.')) return true;
  return protectedIps().includes(v);
}

/** 'sudo -n ' prefix when the SSH user isn't root (fail2ban-client/systemctl/tee need root). */
function rootPrefix(server) {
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

/** Run a shell command on the box; returns { code, stdout, stderr } without throwing. */
async function run(server, cmd) {
  return execOnce(server, cmd, 20000);
}

/**
 * Read the full fail2ban state in ONE SSH round-trip using section markers, then parse. Reads
 * are tolerant: a disabled/missing jail yields enabled:false with zeroed stats.
 */
async function readState(server) {
  const p = rootPrefix(server);
  const jail = shellQuote(ASTERISK_JAIL);
  const parts = [
    "echo '@@ACTIVE'", `${p}systemctl is-active fail2ban 2>&1 || true`,
    "echo '@@STATUS'", `${p}fail2ban-client status ${jail} 2>&1 || true`,
    "echo '@@IGNOREIP'", `${p}fail2ban-client get ${jail} ignoreip 2>&1 || true`,
    "echo '@@BANTIME'", `${p}fail2ban-client get ${jail} bantime 2>&1 || true`,
    "echo '@@FINDTIME'", `${p}fail2ban-client get ${jail} findtime 2>&1 || true`,
    "echo '@@MAXRETRY'", `${p}fail2ban-client get ${jail} maxretry 2>&1 || true`,
  ];
  const r = await run(server, parts.join('; '));
  const text = r.stdout || '';

  const section = (name, next) => {
    const start = text.indexOf(`@@${name}`);
    if (start < 0) return '';
    const from = start + `@@${name}`.length;
    const end = next ? text.indexOf(`@@${next}`, from) : text.length;
    return text.slice(from, end < 0 ? text.length : end).trim();
  };

  const activeRaw = section('ACTIVE', 'STATUS');
  const statusRaw = section('STATUS', 'IGNOREIP');
  const ignoreRaw = section('IGNOREIP', 'BANTIME');
  const bantimeRaw = section('BANTIME', 'FINDTIME');
  const findtimeRaw = section('FINDTIME', 'MAXRETRY');
  const maxretryRaw = section('MAXRETRY', null);

  const active = activeRaw.split('\n').some((l) => l.trim() === 'active');
  const enabled = /Status for the jail/i.test(statusRaw);
  const stats = parseJailStatus(statusRaw);
  const ignoreip = parseIgnoreip(ignoreRaw);

  const whitelist = ignoreip.map((ip) => ({ ip, protected: isProtectedIp(ip) }));

  return {
    active,
    logPath: F2B_LOG_PATH,
    jail: {
      name: ASTERISK_JAIL,
      enabled,
      currentlyBanned: stats.currentlyBanned,
      totalBanned: stats.totalBanned,
      currentlyFailed: stats.currentlyFailed,
      totalFailed: stats.totalFailed,
      bannedIps: stats.bannedIps,
    },
    settings: {
      bantime: parseGetInt(bantimeRaw),
      findtime: parseGetInt(findtimeRaw),
      maxretry: parseGetInt(maxretryRaw),
    },
    whitelist,
    protectedIps: protectedIps(),
    wisecallIp: config.asterisk.wisecallPublicIp || null,
  };
}

/**
 * Persist operator settings + ignoreip by writing the wisecall drop-in and reloading the jail.
 * Always forces the protected IPs into ignoreip so the control plane stays safe.
 */
async function writeOverrideAndReload(server, { bantime, findtime, maxretry, ignoreip }) {
  const forced = protectedIps();
  const merged = [...forced];
  for (const ip of ignoreip) {
    if (!merged.includes(ip)) merged.push(ip);
  }
  const content = buildJailOverride({ bantime, findtime, maxretry, ignoreip: merged });
  const p = rootPrefix(server);
  const writeCmd = buildWriteFileCommand(OVERRIDE_PATH, content, { sudo: p !== '' });
  const reloadCmd = `${p}fail2ban-client reload ${shellQuote(ASTERISK_JAIL)}`;
  const r = await run(server, `${writeCmd} && ${reloadCmd}`);
  if (r.code !== 0) {
    throw new BadRequestError(`fail2ban update failed: ${r.stderr || r.stdout || `exit ${r.code}`}`);
  }
}

export class AsteriskServerFail2banController {
  static async getStatus(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      res.json({ success: true, data: await readState(server) });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  static async unban(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const { valid, value: ip } = validateIpOrCidr(req.body?.ip);
      if (!valid) throw new BadRequestError('Invalid IP address');

      const p = rootPrefix(server);
      const cmd = `${p}fail2ban-client set ${shellQuote(ASTERISK_JAIL)} unbanip ${shellQuote(ip)}`;
      const r = await run(server, cmd);
      // Unbanning an IP that isn't currently banned is a no-op, not an error we surface.
      if (r.code !== 0 && !/not banned|is not banned/i.test(r.stdout + r.stderr)) {
        throw new BadRequestError(`unban failed: ${r.stderr || r.stdout || `exit ${r.code}`}`);
      }
      logger.warn({ userId: req.user?.id, serverId: server.id, ip }, 'Box fail2ban unban');
      res.json({ success: true, data: await readState(server) });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  static async whitelist(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const action = String(req.body?.action || '').toLowerCase();
      const { valid, value: ip } = validateIpOrCidr(req.body?.ip);
      if (!valid) throw new BadRequestError('Invalid IP address or CIDR');
      if (!['add', 'remove'].includes(action)) throw new BadRequestError("action must be 'add' or 'remove'");

      if (action === 'remove' && isProtectedIp(ip)) {
        throw new BadRequestError(
          'This is a wisecall control-plane / localhost IP and cannot be removed — it would let fail2ban lock wisecall out of this box.'
        );
      }

      const state = await readState(server);
      const current = state.whitelist.map((w) => w.ip);
      let next;
      if (action === 'add') {
        next = current.includes(ip) ? current : [...current, ip];
      } else {
        next = current.filter((x) => x !== ip);
      }

      await writeOverrideAndReload(server, {
        bantime: state.settings.bantime,
        findtime: state.settings.findtime,
        maxretry: state.settings.maxretry,
        ignoreip: next,
      });
      logger.warn({ userId: req.user?.id, serverId: server.id, action, ip }, 'Box fail2ban whitelist change');
      res.json({ success: true, data: await readState(server) });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  static async settings(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const state = await readState(server);

      const resolved = {
        bantime: state.settings.bantime,
        findtime: state.settings.findtime,
        maxretry: state.settings.maxretry,
      };
      let changed = false;
      for (const key of ['bantime', 'findtime', 'maxretry']) {
        if (req.body?.[key] === undefined || req.body?.[key] === null || req.body?.[key] === '') continue;
        const check = validateBanSetting(key, req.body[key]);
        if (!check.valid) {
          throw new BadRequestError(
            key === 'maxretry'
              ? 'maxretry must be a whole number between 1 and 100'
              : `${key} must be a whole number of seconds (1 and up)`
          );
        }
        resolved[key] = check.value;
        changed = true;
      }
      if (!changed) throw new BadRequestError('No settings provided to update');
      if (resolved.bantime == null || resolved.findtime == null || resolved.maxretry == null) {
        throw new BadRequestError('Could not read current fail2ban settings from the box');
      }

      await writeOverrideAndReload(server, {
        bantime: resolved.bantime,
        findtime: resolved.findtime,
        maxretry: resolved.maxretry,
        ignoreip: state.whitelist.map((w) => w.ip),
      });
      logger.warn({ userId: req.user?.id, serverId: server.id, settings: resolved }, 'Box fail2ban settings change');
      res.json({ success: true, data: await readState(server) });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }
}
