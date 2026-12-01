import net from 'net';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { logger } from '../../utils/logger.js';

const execFileAsync = promisify(execFile);

// Critical ports that must never be closable from the UI, to prevent locking the operator
// out of the management plane: 22 = SSH, 80/443 = the wisecall dashboard + API itself.
const PROTECTED_PORTS = [22, 80, 443];

/**
 * Run a `ufw` subcommand as root. Uses execFile with an argument ARRAY (never a shell string)
 * and `sudo -n` (non-interactive), so operator-supplied values (IPs, ports) cannot be shell-
 * injected. deployer has passwordless sudo for ufw on this host.
 */
async function ufw(args) {
  const { stdout } = await execFileAsync('sudo', ['-n', 'ufw', ...args], { timeout: 15000 });
  return stdout;
}

/** Validate an IPv4/IPv6 address or CIDR. Returns { valid, value } (value is the trimmed input). */
function validateIpOrCidr(input) {
  const value = String(input == null ? '' : input).trim();
  if (!value || value.length > 49) return { valid: false, value };
  let host = value;
  let prefix = null;
  if (value.includes('/')) {
    const parts = value.split('/');
    if (parts.length !== 2) return { valid: false, value };
    host = parts[0];
    prefix = Number(parts[1]);
    if (!Number.isInteger(prefix) || prefix < 0) return { valid: false, value };
  }
  const fam = net.isIP(host);
  if (fam === 0) return { valid: false, value };
  if (prefix !== null) {
    const max = fam === 4 ? 32 : 128;
    if (prefix > max) return { valid: false, value };
  }
  return { valid: true, value };
}

/** Validate a port number (1-65535). */
function validatePort(input) {
  const n = Number(input);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return { valid: false, value: n };
  return { valid: true, value: n };
}

/** Validate a protocol: tcp | udp | both. */
function validateProto(input) {
  const p = String(input || 'tcp').toLowerCase();
  if (!['tcp', 'udp', 'both'].includes(p)) return { valid: false, value: p };
  return { valid: true, value: p };
}

function stripV6(s) {
  return s.replace(/\s*\(v6\)\s*$/, '').trim();
}

/**
 * Parse `ufw status verbose` into a structured state: status, defaults, logging, and the rule
 * list split into whitelisted IPs (allow-from-IP, all ports), open ports (allow port from
 * anywhere), and everything else (display-only — includes IP-restricted SSH rules, app
 * profiles, etc., which the UI intentionally will not let you delete).
 */
function parseStatus(raw) {
  const lines = raw.split('\n');
  let active = false;
  let defaultIncoming = null;
  let defaultOutgoing = null;
  let logging = null;

  for (const line of lines) {
    const s = line.trim();
    if (/^Status:/i.test(s)) active = /active/i.test(s);
    else if (/^Logging:/i.test(s)) logging = s.replace(/^Logging:\s*/i, '');
    else if (/^Default:/i.test(s)) {
      const inc = s.match(/(\w+)\s*\(incoming\)/i);
      const out = s.match(/(\w+)\s*\(outgoing\)/i);
      if (inc) defaultIncoming = inc[1].toLowerCase();
      if (out) defaultOutgoing = out[1].toLowerCase();
    }
  }

  const ruleRe = /^(.+?)\s+(ALLOW|DENY|REJECT|LIMIT)\s+(IN|OUT|FWD)\s+(.+?)\s*$/;
  const seen = new Set();
  const whitelist = [];
  const ports = [];
  const other = [];

  for (const line of lines) {
    const hashIdx = line.indexOf('#');
    const rulePart = hashIdx >= 0 ? line.slice(0, hashIdx) : line;
    const comment = hashIdx >= 0 ? line.slice(hashIdx + 1).trim() : '';
    const m = rulePart.match(ruleRe);
    if (!m) continue;

    const to = stripV6(m[1]);
    const action = m[2].toUpperCase();
    const direction = m[3].toUpperCase();
    const from = stripV6(m[4]);

    const key = `${action}|${direction}|${to}|${from}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const rule = { to, action, direction, from, comment };
    const portMatch = to.match(/^(\d{1,5})(?:\/(tcp|udp))?$/);
    const toAnywhere = /^Anywhere$/i.test(to);
    const fromAnywhere = /^Anywhere$/i.test(from);

    if (action === 'ALLOW' && direction === 'IN' && toAnywhere && !fromAnywhere) {
      whitelist.push({ ip: from, comment });
    } else if (action === 'ALLOW' && direction === 'IN' && portMatch && fromAnywhere) {
      const portNum = Number(portMatch[1]);
      ports.push({
        port: portNum,
        proto: portMatch[2] || 'both',
        protected: PROTECTED_PORTS.includes(portNum),
        comment,
      });
    } else {
      other.push(rule);
    }
  }

  return {
    active,
    defaults: { incoming: defaultIncoming, outgoing: defaultOutgoing },
    logging,
    whitelist,
    ports,
    other,
    protectedPorts: PROTECTED_PORTS,
    sshGraceSeconds: 120,
  };
}

async function getFirewallState() {
  const raw = await ufw(['status', 'verbose']);
  return parseStatus(raw);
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
    try {
      if (action === 'add') await ufw(['allow', 'from', ip]);
      else await ufw(['delete', 'allow', 'from', ip]);
      logger.warn({ userId: req.user?.id, action, ip }, 'Firewall whitelist change');
      res.json(await getFirewallState());
    } catch (error) {
      logger.error({ error: error.message, action, ip }, 'Firewall whitelist change failed');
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
          'Closing 22 (SSH), 80, or 443 (dashboard) would lock you out of the server. Manage these from the console if truly needed.',
      });
    }

    const spec = proto === 'both' ? String(port) : `${port}/${proto}`;
    try {
      if (action === 'open') await ufw(['allow', spec]);
      else await ufw(['delete', 'allow', spec]);
      logger.warn({ userId: req.user?.id, action, port, proto }, 'Firewall port change');
      res.json(await getFirewallState());
    } catch (error) {
      logger.error({ error: error.message, action, port, proto }, 'Firewall port change failed');
      res.status(500).json({ error: 'Firewall change failed', message: error.message });
    }
  }
}
