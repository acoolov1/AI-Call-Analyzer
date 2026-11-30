import { Client as SshClient } from 'ssh2';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { Site } from '../../../core/models/Site.js';
import { User } from '../../../core/models/User.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';
import { FreePbxCdrService } from '../services/freepbx-cdr.service.js';

function sshExec(conn, command, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SSH command timed out')), timeoutMs);
    conn.exec(command, (err, stream) => {
      if (err) { clearTimeout(timer); return reject(err); }
      let stdout = '';
      let stderr = '';
      stream.on('data', (d) => { stdout += d.toString(); });
      stream.stderr.on('data', (d) => { stderr += d.toString(); });
      stream.on('close', (code) => {
        clearTimeout(timer);
        resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code });
      });
    });
  });
}

function sshConnect(settings) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    const config = FreePbxSshService.getSshConfig(settings);
    conn.on('ready', () => resolve(conn));
    conn.on('error', reject);
    conn.connect(config);
  });
}

function escapePhp(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function normalizeDate(value) {
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function normalizeTime(value) {
  const match = String(value || '').trim().match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return '';
  return `${match[1]}:${match[2]}:${match[3] || '00'}`;
}

function splitLocalDateTime(localDateTime) {
  const match = String(localDateTime || '').trim().match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})$/);
  if (!match) return null;
  return { day: match[1], time: match[2] };
}

function convertWakeupFromPbxToUser(call, pbxTimeZone, userTimeZone) {
  const day = normalizeDate(call?.date);
  const time = normalizeTime(call?.time);
  if (!day || !time) {
    return call;
  }

  const utcIso = FreePbxCdrService.localDatetimeToUtc(`${day} ${time}`, pbxTimeZone || 'UTC');
  const userLocal = FreePbxCdrService.utcToLocalDatetime(utcIso, userTimeZone || 'UTC');
  const parts = splitLocalDateTime(userLocal);
  if (!parts) {
    return call;
  }

  return {
    ...call,
    date: parts.day,
    time: parts.time,
    occurredAt: utcIso,
  };
}

function convertWakeupFromUserToPbx({ day, time, userTimeZone, pbxTimeZone }) {
  const normalizedDay = normalizeDate(day);
  const normalizedTime = normalizeTime(time);
  if (!normalizedDay || !normalizedTime) {
    throw new Error('Invalid date/time.');
  }
  if (!FreePbxCdrService.validateTimeZone(userTimeZone || 'UTC')) {
    throw new Error('Invalid user timezone.');
  }
  if (!FreePbxCdrService.validateTimeZone(pbxTimeZone || 'UTC')) {
    throw new Error('Invalid PBX timezone.');
  }

  const utcIso = FreePbxCdrService.localDatetimeToUtc(
    `${normalizedDay} ${normalizedTime}`,
    userTimeZone || 'UTC'
  );
  const pbxLocal = FreePbxCdrService.utcToLocalDatetime(utcIso, pbxTimeZone || 'UTC');
  const parts = splitLocalDateTime(pbxLocal);
  if (!parts) {
    throw new Error('Failed to convert wakeup time.');
  }

  return {
    day: parts.day,
    time: parts.time,
    utcIso,
  };
}

async function resolveEffectiveUserTimeZone(req, accountId) {
  const requestedUserId = String(req.query?.userId || '').trim() || null;

  const targetUserId = requestedUserId || String(req.user?.id || '').trim() || null;

  if (targetUserId) {
    try {
      const targetUser = await User.findById(targetUserId);
      const scopedMembership = accountId
        ? (targetUser.accessibleAccounts || []).find((membership) => membership.accountId === accountId) || null
        : null;
      const scopedTimeZone =
        scopedMembership?.siteTimezone
        || targetUser.activeMembership?.siteTimezone
        || targetUser.defaultMembership?.siteTimezone
        || targetUser.timezone
        || null;
      if (scopedTimeZone && FreePbxCdrService.validateTimeZone(scopedTimeZone)) {
        return scopedTimeZone;
      }
    } catch {}
  }

  if (accountId) {
    try {
      const primarySite = await Site.findPrimaryByAccountId(accountId);
      const siteTimeZone = String(primarySite?.timezone || '').trim();
      if (siteTimeZone && FreePbxCdrService.validateTimeZone(siteTimeZone)) {
        return siteTimeZone;
      }
    } catch {}
  }

  return 'UTC';
}

async function detectVersion(conn) {
  const res = await sshExec(conn,
    `php -r 'require "/etc/freepbx.conf"; echo method_exists(FreePBX::Create()->Hotelwakeup,"run_action")?"v16":"v15";' 2>&1`,
    15000
  );
  return res.stdout.trim();
}

export class FreepbxWakeupController {

  static async list(req, res, next) {
    try {
      await requirePermission(req, 'wakeup_calls.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const pbxTimeZone = String(settings?.pbx_timezone || 'UTC').trim() || 'UTC';
      const userTimeZone = await resolveEffectiveUserTimeZone(req, accountId);
      const conn = await sshConnect(settings);
      try {
        const version = await detectVersion(conn);
        let calls = [];
        let settings_cfg = {};
        let extensions = {};

        if (version === 'v16') {
          const [callsRes, settRes] = await Promise.all([
            sshExec(conn, `php -r 'require "/etc/freepbx.conf"; echo json_encode(FreePBX::Create()->Hotelwakeup->getAllWakeup());' 2>&1`, 15000),
            sshExec(conn, `php -r 'require "/etc/freepbx.conf"; echo json_encode(FreePBX::Create()->Hotelwakeup->run_action("settings_get"));' 2>&1`, 15000),
          ]);
          try { calls = JSON.parse(callsRes.stdout) || []; } catch {}
          try {
            const s = JSON.parse(settRes.stdout);
            settings_cfg = s.config || s;
            extensions = s.extensions || {};
          } catch {}
          calls = calls.map(c => ({
            id: c.id || String(c.timestamp),
            filename: c.filename,
            timestamp: c.timestamp,
            time: c.time,
            date: c.date,
            destination: c.destination,
            language: c.language || '',
          }));
        } else {
          const [callsRes, settRes] = await Promise.all([
            sshExec(conn, `php -r 'require "/etc/freepbx.conf"; echo json_encode(FreePBX::Create()->Hotelwakeup->getAllCalls());' 2>&1`, 15000),
            sshExec(conn, `php -r 'require "/etc/freepbx.conf"; echo json_encode(FreePBX::Create()->Hotelwakeup->getSetting());' 2>&1`, 15000),
          ]);
          try { calls = JSON.parse(callsRes.stdout) || []; } catch {}
          try { settings_cfg = JSON.parse(settRes.stdout) || {}; } catch {}
          calls = calls.map(c => {
            const ts = c.timestamp || '';
            const ext = c.destination || '';
            return {
              id: String(ts),
              filename: c.filename,
              timestamp: ts,
              time: c.time,
              date: c.date,
              destination: ext,
              language: '',
            };
          });
        }

        const normalizedCalls = calls.map((call) =>
          convertWakeupFromPbxToUser(call, pbxTimeZone, userTimeZone)
        );

        res.json({
          data: {
            calls: normalizedCalls,
            settings: {
              maxretries: Number(settings_cfg.maxretries ?? 3),
              waittime: Number(settings_cfg.waittime ?? 60),
              retrytime: Number(settings_cfg.retrytime ?? 60),
              cnam: settings_cfg.cnam || 'Wake Up Calls',
              cid: settings_cfg.cid || '',
              operator_mode: settings_cfg.operator_mode === 'yes' || settings_cfg.operator_mode === '1' || settings_cfg.operator_mode === true,
              extensionlength: Number(settings_cfg.extensionlength ?? 4),
              operator_extensions: Array.isArray(settings_cfg.operator_extensions) ? settings_cfg.operator_extensions : [],
            },
            extensions,
            version,
          },
        });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'wakeup_calls.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const pbxTimeZone = String(settings?.pbx_timezone || 'UTC').trim() || 'UTC';
      const { destination, day, time, timeZone, language } = req.body;

      if (!destination || !day || !time) {
        return res.status(400).json({ success: false, error: 'Extension, date, and time are required.' });
      }

      const effectiveTimeZone = await resolveEffectiveUserTimeZone(req, accountId);
      const requestedUserTimeZone = String(timeZone || effectiveTimeZone || 'UTC').trim() || 'UTC';
      const converted = convertWakeupFromUserToPbx({
        day,
        time,
        userTimeZone: requestedUserTimeZone,
        pbxTimeZone,
      });

      const lang = language || 'en';
      const safeDest = escapePhp(destination);
      const safeDay = escapePhp(converted.day);
      const safeTime = escapePhp(converted.time);
      const safeLang = escapePhp(lang);

      const conn = await sshConnect(settings);
      try {
        const version = await detectVersion(conn);
        let result;

        if (version === 'v16') {
          const php = `require "/etc/freepbx.conf"; echo json_encode(FreePBX::Create()->Hotelwakeup->run_action("wakeup_create",["day"=>"${safeDay}","time"=>"${safeTime}","destination"=>"${safeDest}","language"=>"${safeLang}"]));`;
          const r = await sshExec(conn, `php -r '${php}' 2>&1`, 15000);
          try { result = JSON.parse(r.stdout); } catch { result = { raw: r.stdout }; }
        } else {
          // v15: addWakeup($destination, $time_unix, $lang)
          const tsPhp = `require "/etc/freepbx.conf"; echo strtotime("${safeDay} ${safeTime}");`;
          const tsRes = await sshExec(conn, `php -r '${tsPhp}' 2>&1`, 10000);
          const ts = tsRes.stdout.trim();
          if (!ts || ts === 'false') {
            return res.status(400).json({ success: false, error: 'Invalid date/time.' });
          }
          const php = `require "/etc/freepbx.conf"; FreePBX::Create()->Hotelwakeup->addWakeup("${safeDest}", ${ts}, "${safeLang}"); echo json_encode(["status"=>true]);`;
          const r = await sshExec(conn, `php -r '${php}' 2>&1`, 15000);
          try { result = JSON.parse(r.stdout); } catch { result = { raw: r.stdout }; }
        }

        if (result?.status === true || result?.raw === 'OK') {
          res.json({ data: { success: true } });
        } else {
          res.status(500).json({ success: false, error: result?.message || 'Failed to create wakeup call.', detail: result });
        }
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'wakeup_calls.delete');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const { callId } = req.params;
      const ext = req.query.ext || '';

      if (!callId) {
        return res.status(400).json({ success: false, error: 'Call ID is required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const version = await detectVersion(conn);

        if (version === 'v16') {
          const safeId = escapePhp(callId);
          const safeExt = escapePhp(ext);
          const php = `require "/etc/freepbx.conf"; echo json_encode(FreePBX::Create()->Hotelwakeup->run_action("wakeup_delete",["id"=>"${safeId}","ext"=>"${safeExt}"]));`;
          await sshExec(conn, `php -r '${php}' 2>&1`, 15000);
        } else {
          // v15: removeWakeup expects the filename
          const filename = `wuc.${escapePhp(callId)}.ext.${escapePhp(ext)}.call`;
          const php = `require "/etc/freepbx.conf"; echo json_encode(FreePBX::Create()->Hotelwakeup->removeWakeup("${filename}"));`;
          await sshExec(conn, `php -r '${php}' 2>&1`, 15000);
        }

        res.json({ data: { success: true } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async updateSettings(req, res, next) {
    try {
      await requirePermission(req, 'wakeup_calls.settings');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const { maxretries, waittime, retrytime, cnam, cid, operator_mode, extensionlength, operator_extensions } = req.body;

      const conn = await sshConnect(settings);
      try {
        const version = await detectVersion(conn);
        const opExts = Array.isArray(operator_extensions) ? operator_extensions : [];

        if (version === 'v16') {
          const opMode = operator_mode ? 'yes' : 'no';
          const opExtPhp = opExts.map(e => `"${escapePhp(e)}"`).join(',');
          const php = `require "/etc/freepbx.conf"; echo json_encode(FreePBX::Create()->Hotelwakeup->run_action("settings_save",[` +
            `"maxretries"=>"${Number(maxretries ?? 3)}",` +
            `"waittime"=>"${Number(waittime ?? 60)}",` +
            `"retrytime"=>"${Number(retrytime ?? 60)}",` +
            `"cnam"=>"${escapePhp(cnam || 'Wake Up Calls')}",` +
            `"cid"=>"${escapePhp(cid || '')}",` +
            `"operator_mode"=>"${opMode}",` +
            `"extensionlength"=>"${Number(extensionlength ?? 4)}",` +
            `"operator_extensions"=>[${opExtPhp}]` +
            `]));`;
          await sshExec(conn, `php -r '${php}' 2>&1`, 15000);
        } else {
          const opMode = operator_mode ? '1' : '0';
          const opExtPhp = opExts.map(e => `"${escapePhp(e)}"`).join(',');
          const php = `require "/etc/freepbx.conf"; FreePBX::Create()->Hotelwakeup->saveSetting([` +
            `"maxretries"=>"${Number(maxretries ?? 3)}",` +
            `"waittime"=>"${Number(waittime ?? 60)}",` +
            `"retrytime"=>"${Number(retrytime ?? 60)}",` +
            `"cnam"=>"${escapePhp(cnam || 'Wake Up Calls')}",` +
            `"cid"=>"${escapePhp(cid || '')}",` +
            `"operator_mode"=>"${opMode}",` +
            `"extensionlength"=>"${Number(extensionlength ?? 4)}",` +
            `"operator_extensions"=>[${opExtPhp}]` +
            `]); echo json_encode(["status"=>true]);`;
          await sshExec(conn, `php -r '${php}' 2>&1`, 15000);
        }

        res.json({ data: { success: true } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }
}
