import { execFile } from 'child_process';
import { promisify } from 'util';
import { logger } from '../../utils/logger.ts';
import {
  validateIpOrCidr,
  validatePort,
  validateProto,
  sanitizeComment,
  parseStatus,
  buildWhitelistArgs,
  buildPortArgs,
} from '../../utils/ufw.ts';

const execFileAsync = promisify(execFile);

// Critical ports that must never be closable from the UI, to prevent locking the operator
// out of the management plane: 80/443 = the wisecall dashboard + API itself. Port 22 (SSH)
// is intentionally NOT protected so the operator can open/close it freely from the UI; the
// reboot grace window is the lockout backstop for SSH.
const PROTECTED_PORTS = [80, 443];

// How long after boot the SSH grace window stays open (kept in sync with the systemd timer).
const SSH_GRACE_SECONDS = 180;

/**
 * Run a `ufw` subcommand as root. Uses execFile with an argument ARRAY (never a shell string)
 * and `sudo -n` (non-interactive), so operator-supplied values (IPs, ports) cannot be shell-
 * injected. deployer has passwordless sudo for ufw on this host.
 */
async function ufw(args) {
  const { stdout } = await execFileAsync('sudo', ['-n', 'ufw', ...args], { timeout: 15000 });
  return stdout;
}

async function getFirewallState() {
  const raw = await ufw(['status', 'verbose']);
  return {
    ...parseStatus(raw, { protectedPorts: PROTECTED_PORTS }),
    protectedPorts: PROTECTED_PORTS,
    sshGraceSeconds: SSH_GRACE_SECONDS,
  };
}

export class AdminFirewallController {
  static async getStatus(req, res) {
    try {
      const state = await getFirewallState();
      res.json(state);
    } catch (error) {
      logger.error({ error: error.message }, 'Failed to read firewall status');
      res.status(500).json({ error: 'Failed to read firewall status', message: error.message });
    }
  }

  static async whitelist(req, res) {
    const action = String(req.body?.action || '').toLowerCase();
    const { valid, value: ip } = validateIpOrCidr(req.body?.ip);
    if (!valid) return res.status(400).json({ error: 'Invalid IP address or CIDR' });
    if (!['add', 'remove'].includes(action)) {
      return res.status(400).json({ error: "action must be 'add' or 'remove'" });
    }

    const scope = String(req.body?.scope || 'all').toLowerCase();
    if (!['all', 'port'].includes(scope)) {
      return res.status(400).json({ error: "scope must be 'all' or 'port'" });
    }

    let port = null;
    let proto = null;
    if (scope === 'port') {
      const portCheck = validatePort(req.body?.port);
      const protoCheck = validateProto(req.body?.proto);
      if (!portCheck.valid) return res.status(400).json({ error: 'Port must be an integer 1-65535' });
      if (!protoCheck.valid) return res.status(400).json({ error: "proto must be 'tcp', 'udp', or 'both'" });
      port = portCheck.value;
      proto = protoCheck.value;
    }

    const description = sanitizeComment(req.body?.description);

    try {
      await ufw(buildWhitelistArgs({ action, ip, scope, portSpec: port != null ? String(port) : null, proto, description }));
      logger.warn({ userId: req.user?.id, action, ip, scope, port, proto }, 'Firewall whitelist change');
      res.json(await getFirewallState());
    } catch (error) {
      logger.error({ error: error.message, action, ip, scope, port, proto }, 'Firewall whitelist change failed');
      res.status(500).json({ error: 'Firewall change failed', message: error.message });
    }
  }

  static async port(req, res) {
    const action = String(req.body?.action || '').toLowerCase();
    const portCheck = validatePort(req.body?.port);
    const protoCheck = validateProto(req.body?.proto);
    if (!portCheck.valid) return res.status(400).json({ error: 'Port must be an integer 1-65535' });
    if (!protoCheck.valid) return res.status(400).json({ error: "proto must be 'tcp', 'udp', or 'both'" });
    if (!['open', 'close'].includes(action)) {
      return res.status(400).json({ error: "action must be 'open' or 'close'" });
    }
    const port = portCheck.value;
    const proto = protoCheck.value;

    if (action === 'close' && PROTECTED_PORTS.includes(port)) {
      return res.status(400).json({
        error: `Port ${port} is protected and cannot be closed from here`,
        message:
          'Closing 80 or 443 would take down the wisecall dashboard + API. Manage these from the console if truly needed.',
      });
    }

    try {
      await ufw(buildPortArgs({ action, portSpec: String(port), proto }));
      logger.warn({ userId: req.user?.id, action, port, proto }, 'Firewall port change');
      res.json(await getFirewallState());
    } catch (error) {
      logger.error({ error: error.message, action, port, proto }, 'Firewall port change failed');
      res.status(500).json({ error: 'Firewall change failed', message: error.message });
    }
  }
}
