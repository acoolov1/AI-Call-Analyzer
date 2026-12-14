import { AsteriskServer } from '../servers/server.model.js';
import { AsteriskTrunk } from '../trunks/trunk.model.js';
import { getSystemTrunkStatuses } from '../trunks/trunk.service.js';
import { execOnce } from '../connection/ssh.client.js';
import { isAsteriskDbConfigured } from '../db.js';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';
import { LOG_ALERT_DEFAULT_BYTES } from './servers-logs.controller.js';
import { getVersionProfile } from '../version-profiles/index.js';
import { catSipConfigFilesCommand, liveSipSettings, sameSipSettings, sipSettings, splitSipConfigFiles } from '../servers/sip-settings.js';

/**
 * Lightweight, aggregated per-server status that feeds the COLLAPSED section dots on the
 * server card (Firewall / Fail2ban / Logs / SIP Settings / Trunks). It is deliberately cheap and fetched once on
 * mount (no polling): a single SSH probe for firewall + fail2ban liveness, plus the existing
 * AMI reader for trunk reachability. The TLS dot comes from server columns, so it isn't here.
 *
 * Each section's FULL detail still loads lazily (and independently) when that section is
 * expanded — this endpoint only answers "is it up?" for the dots.
 */

/**
 * Aggregate the trunk dot over ENABLED system trunks only (a disabled trunk is intentionally
 * off and must not drag the dot to amber):
 *   all enabled online -> 'on' (purple) · some down -> 'warn' (amber) · all down -> 'off' (gray)
 *   none configured -> 'none'
 */
function trunkAggregate(trunks, statuses) {
  const enabled = (trunks || []).filter((t) => !t.disabled);
  const enabledTotal = enabled.length;
  const online = enabled.filter((t) => statuses?.[t.id]?.online).length;
  let state;
  if (enabledTotal === 0) state = 'none';
  else if (online === enabledTotal) state = 'on';
  else if (online === 0) state = 'off';
  else state = 'warn';
  return { enabledTotal, online, state };
}

export class AsteriskServerSectionStatusController {
  /** GET /servers/:id/section-status — { firewall, fail2ban, logs, sip, trunks } for the collapsed dots. */
  static async get(req, res, next) {
    try {
      if (!isAsteriskDbConfigured()) {
        throw new BadRequestError(
          'The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.'
        );
      }
      const server = await AsteriskServer.getByIdWithSecrets(req.params.id);
      if (!server) throw new NotFoundError('Asterisk server');

      // ONE SSH call for firewall + fail2ban liveness + logs health + SIP settings. Best-effort: a probe
      // failure just leaves those dots gray rather than failing the whole response.
      let firewallActive = false;
      let fail2banActive = false;
      let timezone = null;
      // Logs dot: 'on' purple (rotation managed + dir under threshold), 'warn' amber
      // (rotation missing/unmanaged OR over threshold), 'off' gray (couldn't read the box).
      let logsState = 'off';
      // SIP Settings dot: whether the box runs the saved settings (null when it couldn't be read).
      let sipInSync = null;
      try {
        const sudo = (server.ssh_username || 'root') === 'root' ? '' : 'sudo -n ';
        const cmd =
          `${sudo}ufw status 2>/dev/null | head -n1; echo '==F2B=='; systemctl is-active fail2ban 2>/dev/null || true; ` +
          `echo '==ROT=='; ${sudo}cat /etc/logrotate.d/asterisk 2>/dev/null; ` +
          `echo '==DU=='; ${sudo}du -sb /var/log/asterisk 2>/dev/null; ` +
          `echo '==TZ=='; timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null; ` +
          catSipConfigFilesCommand(getVersionProfile(server.target_version).paths.etc, sudo);
        const r = await execOnce(server, cmd, 15000);
        const out = String(r.stdout || '');
        const ufwPart = (out.split('==F2B==')[0] || '');
        const f2bPart = (out.split('==F2B==')[1] || '').split('==ROT==')[0];
        const rotPart = (out.split('==ROT==')[1] || '').split('==DU==')[0];
        const duPart = (out.split('==DU==')[1] || '').split('==TZ==')[0];
        const tzPart = (out.split('==TZ==')[1] || '').split('==FILE ')[0];
        timezone = tzPart.trim().split('\n').pop().trim() || null;
        firewallActive = /Status:\s*active/i.test(ufwPart);
        fail2banActive = f2bPart.trim().split('\n').pop().trim() === 'active';

        const rotationManaged = /Managed by wisecall/.test(rotPart);
        const dirBytes = Number(String(duPart).trim().split(/\s+/)[0]) || 0;
        const threshold = server.log_alert_bytes != null ? Number(server.log_alert_bytes) : LOG_ALERT_DEFAULT_BYTES;
        logsState = rotationManaged && dirBytes < threshold ? 'on' : 'warn';
        sipInSync = sameSipSettings(liveSipSettings(splitSipConfigFiles(out)), sipSettings(server.sip_settings));
      } catch (err) {
        logger.warn({ serverId: server.id, error: err.message }, 'Section-status box probe failed');
      }

      // Trunks: DB list (enabled/disabled) + AMI online states (reuses the tested reader).
      let trunks = { enabledTotal: 0, online: 0, state: 'none' };
      try {
        const [list, statuses] = await Promise.all([
          AsteriskTrunk.listBySystem(server.id),
          getSystemTrunkStatuses(server.id),
        ]);
        trunks = trunkAggregate(list, statuses);
      } catch (err) {
        logger.warn({ serverId: server.id, error: err.message }, 'Section-status trunk aggregate failed');
      }

      res.json({
        success: true,
        data: {
          timezone,
          firewall: { active: firewallActive },
          fail2ban: { active: fail2banActive },
          logs: { state: logsState },
          sip: { inSync: sipInSync },
          trunks,
        },
      });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }
}
