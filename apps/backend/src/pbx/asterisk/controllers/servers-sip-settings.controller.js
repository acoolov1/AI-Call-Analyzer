import { AsteriskServer } from '../servers/server.model.js';
import { execOnce, markedSections, withSession } from '../connection/ssh.client.js';
import { getVersionProfile } from '../version-profiles/index.js';
import { isAsteriskDbConfigured } from '../db.js';
import {
  SIP_CONFIG_FILES,
  catSipConfigFilesCommand,
  liveSipSettings,
  parseSipSettings,
  renderSipConfigFiles,
  sameSipSettings,
  sipConfigFiles,
  sipSettings,
  transportsDiffer,
} from '../servers/sip-settings.js';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';

/**
 * Servers > SIP Settings: the box's transport ports, RTP range, NAT and STUN. Settings are
 * saved on the server record, then the managed config files are rewritten over SSH. Transport
 * changes restart Asterisk (PJSIP can't rebind a running transport); the rest reloads.
 */

async function loadServer(id) {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError('The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.');
  }
  const server = await AsteriskServer.getByIdWithSecrets(id);
  if (!server) throw new NotFoundError('Asterisk server');
  const { paths } = getVersionProfile(server.target_version);
  const sudo = (server.ssh_username || 'root') === 'root' ? '' : 'sudo -n ';
  return { server, paths, sudo };
}

async function readLiveFiles(server, paths, sudo) {
  const r = await execOnce(server, catSipConfigFilesCommand(paths.etc, sudo), 20000);
  return sipConfigFiles(markedSections(r.stdout));
}

function view(saved, liveFiles) {
  const live = liveSipSettings(liveFiles);
  return { settings: saved, live, inSync: sameSipSettings(live, saved) };
}

export class AsteriskServerSipSettingsController {
  /** GET /servers/:id/sip-settings: saved settings, what the box runs, and whether they match. */
  static async get(req, res, next) {
    try {
      const { server, paths, sudo } = await loadServer(req.params.id);
      res.json({ success: true, data: view(sipSettings(server.sip_settings), await readLiveFiles(server, paths, sudo)) });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /servers/:id/sip-settings: save and apply. Changes to the transports need
   * `confirmRestart: true`, since Asterisk restarts and active calls drop.
   */
  static async apply(req, res, next) {
    try {
      const { server, paths, sudo } = await loadServer(req.params.id);
      const settings = parseSipSettings(req.body);
      const liveFiles = await readLiveFiles(server, paths, sudo);
      const restart = transportsDiffer(liveSipSettings(liveFiles), settings);
      if (restart && req.body?.confirmRestart !== true) {
        throw new BadRequestError('These changes restart Asterisk on this server, which drops active calls. Confirm to apply them.');
      }

      await AsteriskServer.setSipSettings(server.id, settings);

      const rendered = renderSipConfigFiles(settings, paths);
      const changed = SIP_CONFIG_FILES.filter((f) => rendered[f].trimEnd() !== (liveFiles[f] ?? '').trimEnd());
      await withSession(server, async (session) => {
        for (const file of changed) {
          const tmp = `/tmp/wisecall-sip-${file.split('/').pop()}`;
          await session.writeFile(tmp, rendered[file], 0o640);
          const r = await session.exec(`${sudo}install -m 640 -o ${paths.runUser} -g ${paths.runUser} ${tmp} ${paths.etc}/${file} && rm -f ${tmp}`, 20000);
          if (r.code !== 0) throw new BadRequestError(`Couldn't write ${file} on the server: ${(r.stderr || r.stdout).trim()}`);
        }
        if (!changed.length) return;
        if (restart) {
          await session.exec(`${sudo}asterisk -rx 'core restart now'`, 20000);
          const booted = await session.exec(
            `for i in $(seq 1 30); do sleep 2; ${sudo}asterisk -rx 'core waitfullybooted' >/dev/null 2>&1 && exit 0; done; exit 1`,
            90000
          );
          if (booted.code !== 0) throw new BadRequestError('Asterisk did not come back within 60 seconds after the restart. Check the server.');
        } else {
          if (changed.includes('rtp.conf')) await session.exec(`${sudo}asterisk -rx 'module reload res_rtp_asterisk.so'`, 20000);
          if (changed.includes('http.conf')) await session.exec(`${sudo}asterisk -rx 'core reload'`, 30000);
          if (changed.includes('wisecall/includes/transports.conf')) await session.exec(`${sudo}asterisk -rx 'pjsip reload'`, 30000);
        }
      });
      logger.info({ serverId: server.id, changed, restart }, 'Applied SIP settings');

      res.json({ success: true, data: { ...view(settings, await readLiveFiles(server, paths, sudo)), restarted: restart && changed.length > 0 } });
    } catch (error) {
      next(error);
    }
  }
}
