import { AsteriskServer } from '../servers/server.model.js';
import { execOnce } from '../connection/ssh.client.js';
import { isAsteriskDbConfigured } from '../db.js';
import { config } from '../../../config/env.ts';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';
import {
  validateIpOrCidr,
  validatePortSpec,
  validateProto,
  sanitizeComment,
  parseStatus,
  buildWhitelistArgs,
  buildPortArgs,
  toShellCommand,
} from '../../../utils/ufw.ts';

/**
 * Per-box firewall control for the Asterisk fleet. Reads and edits the box's ufw rules over
 * the SAME SSH channel used for provisioning/health — nothing is installed on the box.
 *
 * LOCKOUT SAFETY: unlike the wisecall host, an Asterisk box has no reboot-grace backstop. If
 * the wisecall control-plane whitelist (or SSH/AMI/ARI) were removed, wisecall would lose all
 * management of the box. So the wisecall control IP's whitelist rules are non-removable and
 * the control-plane ports are non-closable from this UI.
 */
const BOX_PROTECTED_PORTS = [22, 5038, 8088]; // SSH, AMI, ARI

function protectedIps() {
  const ip = config.asterisk.wisecallPublicIp;
  return ip ? [ip] : [];
}

/** Run `ufw ...` on the box over SSH (sudo -n when the SSH user isn't root). */
async function runUfw(server, args) {
  const prefix = (server.ssh_username || 'root') === 'root' ? 'ufw' : 'sudo -n ufw';
  const cmd = toShellCommand(prefix, args);
  const r = await execOnce(server, cmd, 20000);
  if (r.code !== 0) {
    throw new BadRequestError(`ufw command failed: ${r.stderr || r.stdout || `exit ${r.code}`}`);
  }
  return r.stdout;
}

async function getServerWithSecrets(id) {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError('The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.');
  }
  const server = await AsteriskServer.getByIdWithSecrets(id);
  if (!server) throw new NotFoundError('Asterisk server');
  return server;
}

async function readState(server) {
  const raw = await runUfw(server, ['status', 'verbose']);
  const state = parseStatus(raw, { protectedPorts: BOX_PROTECTED_PORTS, protectedIps: protectedIps() });
  return {
    ...state,
    protectedPorts: BOX_PROTECTED_PORTS,
    protectedIps: protectedIps(),
    wisecallIp: config.asterisk.wisecallPublicIp || null,
  };
}

export class AsteriskServerFirewallController {
  static async getStatus(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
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

      const scope = String(req.body?.scope || 'all').toLowerCase();
      if (!['all', 'port'].includes(scope)) throw new BadRequestError("scope must be 'all' or 'port'");

      let portSpec = null;
      let proto = null;
      if (scope === 'port') {
        const portCheck = validatePortSpec(req.body?.portSpec ?? req.body?.port);
        const protoCheck = validateProto(req.body?.proto);
        if (!portCheck.valid) throw new BadRequestError('Port must be 1-65535 or a range like 10000:20000');
        if (!protoCheck.valid) throw new BadRequestError("proto must be 'tcp', 'udp', or 'both'");
        if (portCheck.isRange && protoCheck.value === 'both') {
          throw new BadRequestError('A protocol (TCP or UDP) is required for a port range');
        }
        portSpec = portCheck.spec;
        proto = protoCheck.value;
      }

      if (action === 'remove' && protectedIps().includes(ip)) {
        throw new BadRequestError(
          'This is the wisecall control-plane IP and cannot be removed — it would lock wisecall out of this box.'
        );
      }

      const description = sanitizeComment(req.body?.description);
      await runUfw(server, buildWhitelistArgs({ action, ip, scope, portSpec, proto, description }));
      logger.warn(
        { userId: req.user?.id, serverId: server.id, action, ip, scope, portSpec, proto },
        'Box firewall whitelist change'
      );
      res.json({ success: true, data: await readState(server) });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  static async port(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);

      const action = String(req.body?.action || '').toLowerCase();
      const portCheck = validatePortSpec(req.body?.portSpec ?? req.body?.port);
      const protoCheck = validateProto(req.body?.proto);
      if (!portCheck.valid) throw new BadRequestError('Port must be 1-65535 or a range like 10000:20000');
      if (!protoCheck.valid) throw new BadRequestError("proto must be 'tcp', 'udp', or 'both'");
      if (!['open', 'close'].includes(action)) throw new BadRequestError("action must be 'open' or 'close'");
      if (portCheck.isRange && protoCheck.value === 'both') {
        throw new BadRequestError('A protocol (TCP or UDP) is required for a port range');
      }

      const portSpec = portCheck.spec;
      const proto = protoCheck.value;

      if (action === 'close' && !portCheck.isRange && BOX_PROTECTED_PORTS.includes(portCheck.startPort)) {
        throw new BadRequestError(
          `Port ${portSpec} is a wisecall control-plane port (SSH/AMI/ARI) and cannot be closed from here.`
        );
      }

      const description = sanitizeComment(req.body?.description);
      await runUfw(server, buildPortArgs({ action, portSpec, proto, description }));
      logger.warn({ userId: req.user?.id, serverId: server.id, action, portSpec, proto }, 'Box firewall port change');
      res.json({ success: true, data: await readState(server) });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  /**
   * GET /servers/:id/firewall/listening-ports — read-only diagnostic: a clean, de-noised
   * listing of every TCP/UDP listening socket on the box as `PROTO  ADDRESS:PORT  PROCESS`.
   * `ss` reports the owning process straight from the kernel, so labels aren't inferred.
   * Returns the raw text for display; no parsing is relied upon on our side.
   */
  static async listeningPorts(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      // -p needs root to see other processes' names; sudo -n when the SSH user isn't root.
      const ss = (server.ssh_username || 'root') === 'root' ? 'ss' : 'sudo -n ss';
      const cmd =
        `${ss} -tulpnH | awk '{p=$7; sub(/^users:\\(\\("/,"",p); sub(/".*/,"",p); ` +
        `printf "%-4s %-24s %s\\n", toupper($1), $5, p}' | sort -k1,1 -k2,2V | column -t`;
      const r = await execOnce(server, cmd, 20000);
      if (r.code !== 0) {
        throw new BadRequestError(`Failed to read listening ports: ${r.stderr || r.stdout || `exit ${r.code}`}`);
      }
      res.json({ success: true, data: { output: (r.stdout || '').replace(/\s+$/, '') } });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }
}
