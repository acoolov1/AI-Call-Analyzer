import { AsteriskServer } from '../servers/server.model.js';
import { execOnce } from '../connection/ssh.client.js';
import { isAsteriskDbConfigured } from '../db.js';
import { BadRequestError, NotFoundError } from '../../../utils/errors.js';

/**
 * Read-only OS resource snapshot for the server card's "Resources" section. One cheap SSH call
 * gathers load / memory / disk / uptime from /proc + coreutils (no installs, no polling). A
 * separate on-demand call lists the top processes when that button is expanded. Mirrors the
 * lazy, fetch-once pattern of the Firewall/Logs sections.
 */

async function getServerWithSecrets(id) {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError('The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.');
  }
  const server = await AsteriskServer.getByIdWithSecrets(id);
  if (!server) throw new NotFoundError('Asterisk server');
  return server;
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Parse `pid comm %cpu %mem` lines into [{ pid, command, cpu, mem }], newest-first as given. */
function parseProcs(block) {
  const rows = [];
  for (const line of String(block || '').split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t.length < 4) continue;
    const pid = num(t[0]);
    const mem = num(t[t.length - 1]);
    const cpu = num(t[t.length - 2]);
    const command = t.slice(1, t.length - 2).join(' ');
    if (pid == null || !command) continue;
    if (command === 'ps') continue; // the measuring process itself
    rows.push({ pid, command, cpu, mem });
  }
  return rows;
}

export class AsteriskServerResourcesController {
  /** GET /servers/:id/resources — load / memory / disk / uptime (one cheap SSH call). */
  static async get(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const cmd = [
        'echo ==LOAD==', 'cat /proc/loadavg 2>/dev/null',
        'echo ==NPROC==', 'nproc 2>/dev/null',
        'echo ==MEM==', "free -b 2>/dev/null | awk '/^Mem:/{print \"M\",$2,$3,$7} /^Swap:/{print \"S\",$2,$3}'",
        'echo ==DISK==', 'df -PB1 / 2>/dev/null | tail -n1',
        'echo ==UP==', 'cat /proc/uptime 2>/dev/null',
        'echo ==CPU==', "grep -m1 'model name' /proc/cpuinfo 2>/dev/null | cut -d: -f2-",
      ].join('; ');
      const r = await execOnce(server, cmd, 15000);
      const out = String(r.stdout || '');
      const pick = (a, b) => (out.split(a)[1] || '').split(b)[0];

      const loadParts = pick('==LOAD==', '==NPROC==').trim().split(/\s+/);
      const loadavg = [num(loadParts[0]), num(loadParts[1]), num(loadParts[2])];
      const cores = num(pick('==NPROC==', '==MEM==').trim());

      let mem = { total: null, used: null, available: null };
      let swap = { total: null, used: null };
      for (const line of pick('==MEM==', '==DISK==').trim().split('\n')) {
        const t = line.trim().split(/\s+/);
        if (t[0] === 'M') mem = { total: num(t[1]), used: num(t[2]), available: num(t[3]) };
        else if (t[0] === 'S') swap = { total: num(t[1]), used: num(t[2]) };
      }

      const d = pick('==DISK==', '==UP==').trim().split(/\s+/);
      // df -PB1 /: Filesystem 1B-blocks Used Available Capacity Mounted-on
      const disk = {
        total: num(d[1]),
        used: num(d[2]),
        available: num(d[3]),
        usePct: d[4] ? num(String(d[4]).replace('%', '')) : null,
        mount: d[5] || '/',
      };

      const uptimeSeconds = num(pick('==UP==', '==CPU==').trim().split(/\s+/)[0]);
      const cpuModel = pick('==CPU==', '\u0000').trim() || null;

      res.json({
        success: true,
        data: { loadavg, cores, cpuModel, mem, swap, disk, uptimeSeconds },
      });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  /** GET /servers/:id/resources/processes — top processes by CPU and by memory (on demand). */
  static async processes(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const cmd = [
        'echo ==BYCPU==',
        'ps -eo pid,comm,%cpu,%mem --sort=-%cpu --no-headers 2>/dev/null | head -n 7',
        'echo ==BYMEM==',
        'ps -eo pid,comm,%cpu,%mem --sort=-%mem --no-headers 2>/dev/null | head -n 7',
      ].join('; ');
      const r = await execOnce(server, cmd, 15000);
      const out = String(r.stdout || '');
      const byCpu = parseProcs((out.split('==BYCPU==')[1] || '').split('==BYMEM==')[0]).slice(0, 5);
      const byMem = parseProcs(out.split('==BYMEM==')[1] || '').slice(0, 5);
      res.json({ success: true, data: { byCpu, byMem } });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }
}
