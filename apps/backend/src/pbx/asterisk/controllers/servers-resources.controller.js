import { AsteriskServer } from '../servers/server.model.js';
import { execOnce, markedSections } from '../connection/ssh.client.js';
import { parseResources, resourcesCommand } from '../servers/resources.js';
import { isAsteriskDbConfigured } from '../db.js';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';

/**
 * Read-only OS resource snapshot for the server card's "Resources" section. One SSH call
 * gathers CPU usage / load / memory / disk / uptime from /proc + coreutils (no installs, no polling). A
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
  /** GET /servers/:id/resources — CPU usage / load / memory / disk / uptime (one SSH call, ~1s CPU sample). */
  static async get(req, res, next) {
    try {
      const server = await getServerWithSecrets(req.params.id);
      const r = await execOnce(server, resourcesCommand({ sampleCpu: true }), 15000);
      res.json({ success: true, data: parseResources(markedSections(r.stdout)) });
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
