import { validateIpOrCidr, shellQuote } from './ufw.ts';

/**
 * Shared fail2ban helpers for the per-box Asterisk fail2ban controller
 * (servers-fail2ban.controller.js, run remotely over SSH). Parsing + validation + content
 * builders live here (pure, no SSH) so the controller stays thin, mirroring utils/ufw.ts.
 *
 * Model (live-only, no DB): we READ effective values from `fail2ban-client` (authoritative),
 * and WRITE operator edits (ban settings + extra trusted IPs) into a dedicated drop-in file
 * /etc/fail2ban/jail.d/wisecall-asterisk.local. fail2ban reads jail.d/*.local AFTER jail.local,
 * so the drop-in cleanly overrides the provisioning defaults without the UI and the provision
 * script editing the same file.
 */

/** The jail the Asterisk boxes use (seeded by security.sh). */
export const ASTERISK_JAIL = 'asterisk';
/** Operator-managed override file; read after jail.local so it wins. */
export const OVERRIDE_PATH = '/etc/fail2ban/jail.d/wisecall-asterisk.local';
export const F2B_LOG_PATH = '/var/log/asterisk/fail2ban';

/** Strip fail2ban's tree/box-drawing prefixes ("|-", "`-", "|") from a status line. */
function stripTree(line: unknown): string {
  return String(line || '').replace(/^[\s|`]*[-]*\s*/, '').trim();
}

/**
 * Parse `fail2ban-client status <jail>` into a structured object.
 * Tolerant of fail2ban formatting differences across versions.
 */
export function parseJailStatus(raw: unknown) {
  const text = String(raw || '');
  const num = (re: RegExp): number => {
    const m = text.match(re);
    return m ? Number(m[1]) : 0;
  };
  const currentlyFailed = num(/Currently failed:\s*(\d+)/i);
  const totalFailed = num(/Total failed:\s*(\d+)/i);
  const currentlyBanned = num(/Currently banned:\s*(\d+)/i);
  const totalBanned = num(/Total banned:\s*(\d+)/i);

  let bannedIps: string[] = [];
  const banLine = text.match(/Banned IP list:\s*(.*)/i);
  if (banLine && banLine[1]) {
    bannedIps = banLine[1].trim().split(/\s+/).filter(Boolean);
  }
  return { currentlyFailed, totalFailed, currentlyBanned, totalBanned, bannedIps };
}

/**
 * Parse `fail2ban-client get <jail> ignoreip` into a list of IP/CIDR strings. The output is a
 * small tree ("These IP addresses/networks are ignored: |- 127.0.0.1/8 ..."), so we pull every
 * token that validates as an IP or CIDR regardless of the exact decoration.
 */
export function parseIgnoreip(raw: unknown): string[] {
  const out: string[] = [];
  for (const line of String(raw || '').split('\n')) {
    for (const tok of stripTree(line).split(/[\s,]+/)) {
      const t = tok.trim();
      if (t && validateIpOrCidr(t).valid && !out.includes(t)) out.push(t);
    }
  }
  return out;
}

/** Parse the integer value from a `fail2ban-client get <jail> <key>` response. */
export function parseGetInt(raw: unknown): number | null {
  const m = String(raw || '').match(/-?\d+/);
  return m ? Number(m[0]) : null;
}

/**
 * Validate a ban setting. bantime/findtime are seconds; maxretry is a count. All are positive
 * integers with sane upper bounds (bantime capped at 1 year; findtime at 7 days; maxretry 100).
 */
export function validateBanSetting(key: string, input: unknown) {
  const n = Number(input);
  if (!Number.isInteger(n) || n < 1) return { valid: false, value: n };
  const max = key === 'bantime' ? 31536000 : key === 'findtime' ? 604800 : 100;
  if (n > max) return { valid: false, value: n };
  return { valid: true, value: n };
}

/**
 * Build the wisecall drop-in file content for the asterisk jail. Only the operator-tunable
 * keys live here; `enabled/filter/logpath/backend/port` stay in jail.local. ignoreip is the
 * full effective list (protected IPs are always forced in by the controller).
 */
export function buildJailOverride({
  bantime,
  findtime,
  maxretry,
  ignoreip,
}: {
  bantime: number;
  findtime: number;
  maxretry: number;
  ignoreip?: string[];
}): string {
  const ips = (ignoreip || []).filter(Boolean).join(' ');
  return [
    '# Managed by wisecall. Operator fail2ban overrides for the asterisk jail.',
    '# Read after jail.local (jail.d/*.local wins), so these values take effect.',
    '[asterisk]',
    `bantime  = ${bantime}`,
    `findtime = ${findtime}`,
    `maxretry = ${maxretry}`,
    `ignoreip = ${ips}`,
    '',
  ].join('\n');
}

/**
 * Build a shell command that writes `content` to `path` as root, injection-safe via base64
 * (the payload is alphanumeric). `sudo` prepends `sudo -n ` when the SSH user isn't root.
 */
export function buildWriteFileCommand(path: string, content: unknown, { sudo = false }: { sudo?: boolean } = {}): string {
  const b64 = Buffer.from(String(content), 'utf8').toString('base64');
  const teePrefix = sudo ? 'sudo -n tee' : 'tee';
  return `printf %s ${shellQuote(b64)} | base64 -d | ${teePrefix} ${shellQuote(path)} >/dev/null`;
}
