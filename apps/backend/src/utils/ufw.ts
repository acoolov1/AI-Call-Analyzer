import net from 'node:net';

/**
 * Shared ufw helpers used by BOTH the wisecall host firewall (admin-firewall.controller.js,
 * run locally via execFile) and the per-box Asterisk firewall (servers-firewall.controller.js,
 * run remotely over SSH). Validation + parsing live here so the two surfaces behave identically.
 *
 * SECURITY: these builders return argument ARRAYS. The local host path passes them straight to
 * execFile (no shell). The SSH path turns them into a command string via toShellCommand(), which
 * single-quote-escapes every token — so operator-supplied IPs/ports/notes can never be injected.
 */

interface UfwRule {
  to: string;
  action: string;
  direction: string;
  from: string;
  comment: string;
}

interface UfwWhitelistRule {
  ip: string;
  allPorts: boolean;
  port: number | null;
  portSpec: string | null;
  proto: string | null;
  comment: string;
  protected: boolean;
}

interface UfwPortRule {
  port: number | null;
  portSpec: string;
  proto: string;
  protected: boolean;
  comment: string;
}

/** Validate an IPv4/IPv6 address or CIDR. Returns { valid, value } (value is the trimmed input). */
export function validateIpOrCidr(input: unknown): { valid: boolean; value: string } {
  const value = String(input == null ? '' : input).trim();
  if (!value || value.length > 49) return { valid: false, value };
  let host = value;
  let prefix: number | null = null;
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
export function validatePort(input: unknown): { valid: boolean; value: number } {
  const n = Number(input);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return { valid: false, value: n };
  return { valid: true, value: n };
}

/**
 * Validate a port spec: a single port ("80") OR a range ("10000:20000", "10000-20000" accepted
 * and normalized to ":"). Returns { valid, spec, isRange, startPort }.
 */
export function validatePortSpec(
  input: unknown
): { valid: false } | { valid: true; spec: string; isRange: boolean; startPort: number } {
  const raw = String(input == null ? '' : input).trim().replace('-', ':');
  const single = raw.match(/^(\d{1,5})$/);
  if (single) {
    const n = Number(single[1]);
    if (n < 1 || n > 65535) return { valid: false };
    return { valid: true, spec: String(n), isRange: false, startPort: n };
  }
  const range = raw.match(/^(\d{1,5}):(\d{1,5})$/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (a < 1 || a > 65535 || b < 1 || b > 65535 || a >= b) return { valid: false };
    return { valid: true, spec: `${a}:${b}`, isRange: true, startPort: a };
  }
  return { valid: false };
}

/** Validate a protocol: tcp | udp | both. */
export function validateProto(input: unknown): { valid: boolean; value: string } {
  const p = String(input || 'tcp').toLowerCase();
  if (!['tcp', 'udp', 'both'].includes(p)) return { valid: false, value: p };
  return { valid: true, value: p };
}

/**
 * Sanitize a user-supplied note stored as a ufw rule comment: restrict to a safe printable
 * set and cap length so it round-trips cleanly through `ufw status`. Returns '' when empty.
 */
export function sanitizeComment(input: unknown): string {
  if (input == null) return '';
  return String(input)
    .replace(/[^\w\s.,:/()@#+-]/g, '')
    .slice(0, 120)
    .trim();
}

export function stripV6(s: string): string {
  return s.replace(/\s*\(v6\)\s*$/, '').trim();
}

/**
 * Parse `ufw status verbose` into a structured state. Rules are split into:
 *   - whitelist: allow-from-a-specific-IP (all-ports OR scoped to a single port, e.g. SSH)
 *   - ports:     allow a port from Anywhere (public)
 *   - other:     everything else (port ranges, app profiles, non-ALLOW rules)
 *
 * Options:
 *   protectedPorts  numbers whose public rule must not be closable (marks ports[].protected)
 *   protectedIps    IP/CIDRs whose whitelist rule must not be removable (marks whitelist[].protected)
 */
export function parseStatus(
  raw: unknown,
  { protectedPorts = [], protectedIps = [] }: { protectedPorts?: number[]; protectedIps?: string[] } = {}
) {
  const lines = String(raw || '').split('\n');
  let active = false;
  let defaultIncoming: string | null = null;
  let defaultOutgoing: string | null = null;
  let logging: string | null = null;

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
  const whitelist: UfwWhitelistRule[] = [];
  const ports: UfwPortRule[] = [];
  const other: UfwRule[] = [];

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
    // Matches a single port ("80") or a range ("10000:20000"), with optional /tcp|/udp.
    const portMatch = to.match(/^(\d{1,5}(?::\d{1,5})?)(?:\/(tcp|udp))?$/);
    const toAnywhere = /^Anywhere$/i.test(to);
    const fromAnywhere = /^Anywhere$/i.test(from);

    if (action === 'ALLOW' && direction === 'IN' && !fromAnywhere && (toAnywhere || portMatch)) {
      const allPorts = toAnywhere;
      const spec = allPorts ? null : portMatch![1];
      const isRange = spec ? spec.includes(':') : false;
      whitelist.push({
        ip: from,
        allPorts,
        port: allPorts || isRange ? null : Number(spec),
        portSpec: spec,
        proto: allPorts ? null : (portMatch![2] || 'both'),
        comment,
        protected: protectedIps.includes(from),
      });
    } else if (action === 'ALLOW' && direction === 'IN' && portMatch && fromAnywhere) {
      const spec = portMatch[1];
      const isRange = spec.includes(':');
      const portNum = isRange ? null : Number(spec);
      ports.push({
        port: portNum,
        portSpec: spec,
        proto: portMatch[2] || 'both',
        protected: portNum != null && protectedPorts.includes(portNum),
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
  };
}

/** Build the ufw argument array for an IP-whitelist add/remove (no 'ufw'/sudo prefix). */
export function buildWhitelistArgs({
  action,
  ip,
  scope,
  portSpec,
  proto,
  description,
}: {
  action: 'add' | 'remove';
  ip: string;
  scope?: string;
  portSpec?: string | number | null;
  proto: string;
  description?: string;
}): string[] {
  const scopeArgs = scope === 'port'
    ? ['to', 'any', 'port', String(portSpec), ...(proto !== 'both' ? ['proto', proto] : [])]
    : [];
  if (action === 'add') {
    return ['allow', 'from', ip, ...scopeArgs, ...(description ? ['comment', description] : [])];
  }
  return ['delete', 'allow', 'from', ip, ...scopeArgs];
}

/** Build the ufw argument array for opening/closing a public port/range (no 'ufw'/sudo prefix). */
export function buildPortArgs({
  action,
  portSpec,
  proto,
  description,
}: {
  action: 'open' | 'close';
  portSpec: string | number;
  proto: string;
  description?: string;
}): string[] {
  const spec = proto === 'both' ? String(portSpec) : `${portSpec}/${proto}`;
  if (action === 'open') {
    return ['allow', spec, ...(description ? ['comment', description] : [])];
  }
  return ['delete', 'allow', spec];
}

/** POSIX single-quote-escape one argument for safe use in a remote shell command string. */
export function shellQuote(arg: unknown): string {
  return `'${String(arg).replace(/'/g, `'\\''`)}'`;
}

/** Join a command prefix (e.g. 'ufw' or 'sudo -n ufw') with a quoted argument array. */
export function toShellCommand(prefix: string, args: unknown[]): string {
  return [prefix, ...args.map(shellQuote)].join(' ');
}
