import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { AsteriskServer } from '../server.model.js';
import { getVersionProfile } from '../../version-profiles/index.js';
import { SIP_SETTINGS_DEFAULTS, renderSipConfigFiles, sipSettings } from '../sip-settings.js';
import { execOnce, putFile } from '../../connection/ssh.client.js';
import { checkServerHealth } from '../health.service.js';
import { generateStrongPassword } from '../../../../utils/crypto.ts';
import { config } from '../../../../config/env.ts';
import { logger } from '../../../../utils/logger.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCRIPTS_DIR = path.join(__dirname, 'scripts');
const REMOTE_DIR = '/root/wisecall-provision';

const PHASES = ['bootstrap', 'tls', 'security'];
const POLL_INTERVAL_MS = 8000;
const MAX_WAIT_MS = 50 * 60 * 1000; // source build on 1 vCPU can take a while

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadScript(name) {
  return fs.readFileSync(path.join(SCRIPTS_DIR, `${name}.sh`), 'utf8');
}

function applyTemplate(content, vars) {
  return Object.entries(vars).reduce(
    (acc, [key, value]) => acc.split(`__${key}__`).join(String(value ?? '')),
    content
  );
}

/**
 * Ensure the server has AMI + ARI credentials. Generated strong creds are persisted
 * (encrypted) so the provisioning scripts and later health checks use the same values.
 * Returns the decrypted server record.
 */
async function ensureControlCredentials(serverId) {
  const server = await AsteriskServer.getByIdWithSecrets(serverId);
  if (!server) {
    const err = new Error('Server not found');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const patch = {};
  if (!server.ami_username) patch.amiUsername = 'wisecall';
  if (!server.ami_secret) patch.amiSecret = generateStrongPassword(32);
  if (!server.ari_username) patch.ariUsername = 'wisecall';
  if (!server.ari_password) patch.ariPassword = generateStrongPassword(32);
  if (Object.keys(patch).length) {
    await AsteriskServer.update(serverId, patch);
    return AsteriskServer.getByIdWithSecrets(serverId);
  }
  return server;
}

/** The on-server runner that executes the phases in order and records state. */
function buildRunner() {
  return `#!/usr/bin/env bash
SD="${REMOTE_DIR}"
LOG="$SD/provision.log"
: > "$LOG"
echo running > "$SD/state"
run_phase() {
  echo "$1" > "$SD/phase"
  echo "===== PHASE $1 $(date) =====" >> "$LOG"
  bash "$SD/$1.sh" >> "$LOG" 2>&1
}
if run_phase bootstrap && run_phase tls && run_phase security; then
  echo success > "$SD/state"
else
  echo failed > "$SD/state"
fi
`;
}

/**
 * Provision a registered Asterisk server end-to-end as a BACKGROUND job:
 *   1. generate/persist AMI+ARI creds
 *   2. upload templated phase scripts + runner
 *   3. launch the runner via nohup (survives SSH drops / heavy compile)
 *   4. poll the remote state file, mirroring progress into the DB
 *   5. on success run the composite health check (flips status to online/degraded)
 *
 * Progress is written to the server row (status + last_health.provision) so the UI
 * can poll. This function is intended to be invoked without awaiting from the
 * controller; it manages all its own DB state and never throws to the caller path.
 */
export async function provisionServer(serverId, { onProgress } = {}) {
  const markProgress = async (provision, statusOverride) => {
    try {
      await AsteriskServer.setProvisionProgress(serverId, provision, statusOverride);
    } catch (e) {
      logger.warn({ serverId, error: e.message }, 'Failed to persist provision progress');
    }
    if (typeof onProgress === 'function') {
      try { await onProgress(provision); } catch { /* ignore */ }
    }
  };

  let server;
  try {
    server = await ensureControlCredentials(serverId);
  } catch (error) {
    await markProgress({ status: 'failed', phase: 'init', error: error.message, startedAt: new Date().toISOString() }, 'offline');
    return { ok: false, error: error.message };
  }

  const profile = getVersionProfile(server.target_version);
  const baseVars = {
    WISECALL_ROOT: profile.paths.wisecallRoot,
    ASTERISK_ETC: profile.paths.etc,
    RUN_USER: profile.paths.runUser,
    TARGET_VERSION: server.target_version || '22',
  };

  // tls.sh installs these next to itself, rendered from the server's SIP settings.
  const sipFiles = renderSipConfigFiles(sipSettings(server.sip_settings), profile.paths);

  const files = {
    'bootstrap.sh': applyTemplate(loadScript('bootstrap'), baseVars),
    'tls.sh': applyTemplate(loadScript('tls'), { ...baseVars, BASE_DOMAIN: server.base_domain }),
    'sip-rtp.conf': sipFiles['rtp.conf'],
    'sip-http.conf': sipFiles['http.conf'],
    'sip-transports.conf': sipFiles['wisecall/includes/transports.conf'],
    'security.sh': applyTemplate(loadScript('security'), {
      ...baseVars,
      WISECALL_IP: config.asterisk.wisecallPublicIp || '',
      AMI_USERNAME: server.ami_username,
      AMI_SECRET: server.ami_secret,
      ARI_USERNAME: server.ari_username,
      ARI_PASSWORD: server.ari_password,
      // The firewall opens the default RTP range; SIP Settings don't change the firewall.
      RTP_START: SIP_SETTINGS_DEFAULTS.rtpStart,
      RTP_END: SIP_SETTINGS_DEFAULTS.rtpEnd,
    }),
    'run-all.sh': buildRunner(),
  };

  const startedAt = new Date().toISOString();
  await markProgress({ status: 'running', phase: 'uploading', startedAt }, 'provisioning');

  // Upload all scripts.
  try {
    for (const [name, content] of Object.entries(files)) {
      await putFile(server, `${REMOTE_DIR}/${name}`, content);
    }
    // Launch detached so the build survives SSH drops / CPU starvation.
    await execOnce(server, `rm -f ${REMOTE_DIR}/state ${REMOTE_DIR}/phase; nohup bash ${REMOTE_DIR}/run-all.sh >/dev/null 2>&1 & echo launched`, 30000);
  } catch (error) {
    await markProgress({ status: 'failed', phase: 'launch', error: error.message, startedAt }, 'offline');
    return { ok: false, error: error.message };
  }

  // Poll the remote state file.
  const deadline = Date.now() + MAX_WAIT_MS;
  let finalState = 'running';
  let lastPhase = 'bootstrap';
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    let state = '';
    let phase = '';
    try {
      const res = await execOnce(server, `echo "$(cat ${REMOTE_DIR}/state 2>/dev/null)|$(cat ${REMOTE_DIR}/phase 2>/dev/null)"`, 25000);
      [state, phase] = res.stdout.split('|');
    } catch {
      // Transient (box busy / SSH reset) — keep waiting.
      continue;
    }
    if (phase) lastPhase = phase.trim();
    const index = Math.max(0, PHASES.indexOf(lastPhase));
    await markProgress({ status: 'running', phase: lastPhase, index, total: PHASES.length, startedAt }, 'provisioning');

    const s = (state || '').trim();
    if (s === 'success' || s === 'failed') {
      finalState = s;
      break;
    }
  }

  if (finalState === 'success') {
    await markProgress({ status: 'success', phase: 'done', startedAt, finishedAt: new Date().toISOString() }, 'provisioning');
    let health = null;
    try {
      health = await checkServerHealth(serverId); // sets status online/degraded
    } catch (error) {
      logger.warn({ serverId, error: error.message }, 'Post-provision health check failed');
    }
    return { ok: true, health };
  }

  // Failure or timeout — pull the log tail for diagnostics.
  let errorTail = finalState === 'running' ? 'Provisioning timed out' : `Provisioning failed during "${lastPhase}"`;
  try {
    const res = await execOnce(server, `tail -n 25 ${REMOTE_DIR}/provision.log 2>/dev/null`, 25000);
    if (res.stdout) errorTail = `${errorTail}: ${res.stdout.slice(-1500)}`;
  } catch { /* ignore */ }
  await markProgress({ status: 'failed', phase: lastPhase, error: errorTail, startedAt, finishedAt: new Date().toISOString() }, 'offline');
  logger.error({ serverId, phase: lastPhase }, 'Server provisioning failed');
  return { ok: false, error: errorTail };
}
