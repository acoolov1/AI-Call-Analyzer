import { Client as SshClient } from 'ssh2';
import { FreepbxGraphqlService } from '../services/freepbx-graphql.service.js';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { Extension } from '../../../core/models/Extension.js';
import { normalizeRingGroupGrplist } from '../services/freepbx-webphone.service.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';

function requireGraphqlCreds(settings) {
  if (!settings?.graphql_client_id || !settings?.graphql_client_secret) {
    return {
      ok: false,
      error: 'GraphQL API credentials (Client ID and Secret) are required. Configure them in FreePBX Integration settings.',
    };
  }
  const host = settings.graphql_host || settings.ssh_host || settings.host || '';
  if (!host) {
    return { ok: false, error: 'No FreePBX host configured for GraphQL API.' };
  }
  return { ok: true };
}

function requireSshCreds(settings) {
  if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
    return {
      ok: false,
      error: 'SSH credentials are required for Ring Groups CRUD. Configure them in FreePBX Integration settings.',
    };
  }
  return { ok: true };
}

function sshExec(conn, command, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SSH command timed out')), timeoutMs);
    conn.exec(command, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        return reject(err);
      }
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

function shellEscape(value) {
  return `'${String(value ?? '').replace(/'/g, `'\"'\"'`)}'`;
}

function escapeSql(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function parseGroupNumber(value) {
  const safe = Number(value);
  if (!Number.isFinite(safe) || safe < 0) {
    throw Object.assign(new Error('Group number is required.'), { statusCode: 400 });
  }
  return safe;
}

// Allowed FreePBX ring-group recording modes (stored in ringgroups.recording and honored
// by the generated Asterisk dialplan via sub-record-check). force = always record,
// never = never record, dontcare = defer to the extension/trunk policy.
const VALID_RECORDING_MODES = new Set(['force', 'never', 'dontcare']);

// Returns the normalized mode, or undefined when not provided (caller decides the fallback).
// Throws a 400 for any value outside the allowed set so we never write junk into the column.
function validateRecordingMode(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const v = String(value).trim().toLowerCase();
  if (!VALID_RECORDING_MODES.has(v)) {
    throw Object.assign(
      new Error('callRecording must be one of: force, never, dontcare'),
      { statusCode: 400 }
    );
  }
  return v;
}

function flagChecked(value, fallback = '') {
  if (value === undefined) return fallback;
  return value ? 'CHECKED' : '';
}

function flagYesNo(value, fallback = 'no') {
  if (value === undefined) return fallback;
  return value ? 'yes' : 'no';
}

function mapRingGroupRow(row) {
  return {
    id: `ringgroup:${row.grpnum}`,
    groupNumber: Number(row.grpnum),
    description: row.description || '',
    strategy: row.strategy || 'ringall',
    extensionList: row.grplist || '',
    ringTime: Number(row.grptime ?? 20),
    groupPrefix: row.grppre || '',
    ringingMusic: row.ringing || '',
    callRecording: row.recording || 'dontcare',
    postAnswer: row.postdest || '',
    alertInfo: row.alertinfo || '',
    needConf: String(row.needsconf || '').toUpperCase() === 'CHECKED',
    ignoreCallForward: String(row.cfignore || '').toUpperCase() === 'CHECKED',
    ignoreCallWait: String(row.cwignore || '').toUpperCase() === 'CHECKED',
    pickupCall: String(row.cpickup || '').toUpperCase() === 'CHECKED',
    callProgress: String(row.progress || '').toLowerCase() === 'yes',
    answeredElseWhere: String(row.elsewhere || '').toLowerCase() === 'yes',
    fixedcid: '',
    changecid: '',
  };
}

async function mysqlQuery(settings, sql, timeoutMs = 30000) {
  const conn = await sshConnect(settings);
  try {
    const cmd = `mysql -u root asterisk -B -N -e ${shellEscape(sql)}`;
    const result = await sshExec(conn, cmd, timeoutMs);
    if (result.code !== 0) {
      throw new Error(result.stderr || result.stdout || 'MySQL command failed');
    }
    return result.stdout;
  } finally {
    conn.end();
  }
}

async function loadRingGroupRow(settings, groupNumber) {
  const safe = parseGroupNumber(groupNumber);
  const sql = `SELECT grpnum, strategy, grptime, grppre, grplist, annmsg_id, postdest, description, alertinfo, remotealert_id, needsconf, toolate_id, ringing, cwignore, cfignore, cpickup, recording, progress, elsewhere, rvolume FROM ringgroups WHERE grpnum='${escapeSql(safe)}' LIMIT 1`;
  const stdout = await mysqlQuery(settings, sql, 15000);
  if (!stdout) return null;
  const parts = stdout.split('\t');
  if (!parts.length) return null;
  const [
    grpnum, strategy, grptime, grppre, grplist, annmsg_id, postdest, description,
    alertinfo, remotealert_id, needsconf, toolate_id, ringing, cwignore, cfignore,
    cpickup, recording, progress, elsewhere, rvolume,
  ] = parts;
  return {
    grpnum,
    strategy,
    grptime,
    grppre,
    grplist,
    annmsg_id,
    postdest,
    description,
    alertinfo,
    remotealert_id,
    needsconf,
    toolate_id,
    ringing,
    cwignore,
    cfignore,
    cpickup,
    recording,
    progress,
    elsewhere,
    rvolume,
  };
}

function backgroundReload(settings) {
  sshConnect(settings).then(async (conn) => {
    try {
      await sshExec(conn, 'fwconsole reload 2>&1', 60000);
      logger.info('Background fwconsole reload completed');
    } catch (err) {
      logger.warn({ error: err.message }, 'Background fwconsole reload failed');
    } finally {
      conn.end();
    }
  }).catch((err) => {
    logger.warn({ error: err.message }, 'Background reload SSH connect failed');
  });
}

export class FreepbxRingGroupsController {
  static async list(req, res, next) {
    try {
      await requirePermission(req, 'ring_groups.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireGraphqlCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const result = await FreepbxGraphqlService.fetchAllRingGroups(settings);
      // Surface the account's webphone pairs so the UI can show which members have a paired
      // webphone that is auto-added to the ring list (e.g. 201 -> 2010).
      let webphonePairs = [];
      try { webphonePairs = await Extension.findWebphonePairs(accountId); } catch { webphonePairs = []; }
      res.json({ data: { ...result, webphonePairs } });
    } catch (error) {
      next(error);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'ring_groups.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      // FreePBX exposes Ring Groups over GraphQL, but create/update can still return
      // "Internal server error" after mutating data on both v15 and v16.
      // Use SSH/MySQL for reliable CRUD and keep the cross-version GraphQL list query.
      const check = requireSshCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const {
        groupNumber, description, strategy, extensionList, ringTime, groupPrefix, postAnswer,
        ringingMusic, callRecording, alertInfo, needConf, ignoreCallForward, ignoreCallWait,
        pickupCall, callProgress, answeredElseWhere, overrideRingerVolume,
      } = req.body;
      const safeGroupNumber = parseGroupNumber(groupNumber);
      if (!extensionList) {
        return res.status(400).json({ success: false, error: 'Extension list is required.' });
      }
      const recordingMode = validateRecordingMode(callRecording) || 'dontcare';

      const existing = await loadRingGroupRow(settings, safeGroupNumber);
      if (existing) {
        return res.status(409).json({ success: false, error: `Ring group ${safeGroupNumber} already exists.` });
      }

      // Expand the member list so any webphone-enabled member also rings its paired webphone,
      // and normalize to FreePBX's required dash delimiter (the UI may send commas).
      const webphonePairs = await Extension.findWebphonePairs(accountId);
      const normalizedList = normalizeRingGroupGrplist(extensionList, webphonePairs);

      const sql = `
        INSERT INTO ringgroups
          (grpnum, strategy, grptime, grppre, grplist, annmsg_id, postdest, description, alertinfo, remotealert_id, needsconf, toolate_id, ringing, cwignore, cfignore, cpickup, recording, progress, elsewhere, rvolume)
        VALUES
          ('${escapeSql(safeGroupNumber)}', '${escapeSql(strategy || 'ringall')}', ${Number(ringTime) || 20}, '${escapeSql(groupPrefix || '')}', '${escapeSql(normalizedList)}', 0, '${escapeSql(postAnswer || '')}', '${escapeSql(description || '')}', '${escapeSql(alertInfo || '')}', 0, '${escapeSql(flagChecked(needConf, ''))}', 0, '${escapeSql(ringingMusic || '')}', '${escapeSql(flagChecked(ignoreCallWait, ''))}', '${escapeSql(flagChecked(ignoreCallForward, ''))}', '${escapeSql(flagChecked(pickupCall, ''))}', '${escapeSql(recordingMode)}', '${escapeSql(flagYesNo(callProgress, 'no'))}', '${escapeSql(flagYesNo(answeredElseWhere, 'no'))}', '${escapeSql(overrideRingerVolume || '')}')
      `;
      await mysqlQuery(settings, sql, 15000);
      const created = await loadRingGroupRow(settings, safeGroupNumber);
      logger.info({ groupNumber: safeGroupNumber, description }, 'Created ring group via SSH/MySQL');

      res.json({ data: { success: true, ringGroup: created ? mapRingGroupRow(created) : { groupNumber: safeGroupNumber } } });
      backgroundReload(settings);
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  static async update(req, res, next) {
    try {
      await requirePermission(req, 'ring_groups.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireSshCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const groupNumber = parseGroupNumber(req.params.groupNumber);
      const existing = await loadRingGroupRow(settings, groupNumber);
      if (!existing) {
        return res.status(404).json({ success: false, error: `Ring group ${groupNumber} not found.` });
      }
      const {
        description, strategy, extensionList, ringTime, groupPrefix, postAnswer,
        ringingMusic, callRecording, alertInfo, needConf, ignoreCallForward, ignoreCallWait,
        pickupCall, callProgress, answeredElseWhere, overrideRingerVolume,
      } = req.body;
      const recordingMode = validateRecordingMode(callRecording);

      // Expand/normalize the member list (whichever we are about to persist) so webphone
      // members ring their paired webphone and the stored delimiter is always a dash. This
      // also self-heals the existing list on any update.
      const webphonePairs = await Extension.findWebphonePairs(accountId);
      const rawList = extensionList !== undefined ? extensionList : (existing.grplist || '');
      const normalizedList = normalizeRingGroupGrplist(rawList, webphonePairs);

      const sql = `
        UPDATE ringgroups SET
          strategy='${escapeSql(strategy !== undefined ? strategy : existing.strategy || 'ringall')}',
          grptime=${Number(ringTime !== undefined ? ringTime : existing.grptime) || 20},
          grppre='${escapeSql(groupPrefix !== undefined ? groupPrefix : existing.grppre || '')}',
          grplist='${escapeSql(normalizedList)}',
          postdest='${escapeSql(postAnswer !== undefined ? postAnswer : existing.postdest || '')}',
          description='${escapeSql(description !== undefined ? description : existing.description || '')}',
          alertinfo='${escapeSql(alertInfo !== undefined ? alertInfo : existing.alertinfo || '')}',
          needsconf='${escapeSql(flagChecked(needConf, existing.needsconf || ''))}',
          ringing='${escapeSql(ringingMusic !== undefined ? ringingMusic : existing.ringing || '')}',
          cwignore='${escapeSql(flagChecked(ignoreCallWait, existing.cwignore || ''))}',
          cfignore='${escapeSql(flagChecked(ignoreCallForward, existing.cfignore || ''))}',
          cpickup='${escapeSql(flagChecked(pickupCall, existing.cpickup || ''))}',
          recording='${escapeSql(recordingMode !== undefined ? recordingMode : existing.recording || 'dontcare')}',
          progress='${escapeSql(flagYesNo(callProgress, existing.progress || 'no'))}',
          elsewhere='${escapeSql(flagYesNo(answeredElseWhere, existing.elsewhere || 'no'))}',
          rvolume='${escapeSql(overrideRingerVolume !== undefined ? overrideRingerVolume : existing.rvolume || '')}'
        WHERE grpnum='${escapeSql(groupNumber)}'
      `;
      await mysqlQuery(settings, sql, 15000);
      const updated = await loadRingGroupRow(settings, groupNumber);
      logger.info({ groupNumber }, 'Updated ring group via SSH/MySQL');

      res.json({ data: { success: true, ringGroup: updated ? mapRingGroupRow(updated) : { groupNumber } } });
      backgroundReload(settings);
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'ring_groups.delete');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireSshCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const groupNumber = parseGroupNumber(req.params.groupNumber);
      const existing = await loadRingGroupRow(settings, groupNumber);
      if (!existing) {
        return res.status(404).json({ success: false, error: `Ring group ${groupNumber} not found.` });
      }

      const sql = `DELETE FROM ringgroups WHERE grpnum='${escapeSql(groupNumber)}'`;
      await mysqlQuery(settings, sql, 15000);
      logger.info({ groupNumber }, 'Deleted ring group via SSH/MySQL');

      res.json({ data: { success: true, deletedGroupNumber: groupNumber } });
      backgroundReload(settings);
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }
}
