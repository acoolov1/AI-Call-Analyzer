import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { Client as SshClient } from 'ssh2';
import { FreepbxGraphqlService } from './freepbx-graphql.service.js';
import { FreePbxSshService } from './freepbx-ssh.service.js';

// --------------------------------------------------------------------------------------
// Webphone (WebRTC softphone) PBX logic, shared by:
//   - freepbx-webphone.controller.js (account-wide settings + diagnostics)
//   - freepbx-extensions.controller.js (per-extension Enable Webphone)
//
// Provisioning configures a dedicated webrtc-enabled pjsip extension and enables the
// Asterisk HTTP/WSS server to listen publicly. Pairing makes a desk extension and the
// dedicated webphone extension behave as one identity: calls to the desk extension ring
// both devices simultaneously (FreePBX Follow-Me ring-all), and calls from the webphone
// present the desk extension's caller ID.
//   - INTERNAL calls: FreePBX's CID Num/Name aliases (AMPUSER/<webrtc>/cidnum|cidname)
//     rewrite the caller ID. FreePBX intentionally applies these ONLY to internal calls.
//   - EXTERNAL (outbound) calls: the alias is skipped by macro-user-callerid (ARG2=EXTERNAL),
//     so the webphone would otherwise dial out as its own raw extension number. CID-restricted
//     outbound routes (match_cid) then reject it. To fix this we install a reload-safe hook in
//     [from-internal-custom] (extensions_custom.conf) that, for calls from the webphone ext,
//     rewrites CALLERID(num) to the desk extension and re-enters from-internal, so the call is
//     routed exactly as if the desk extension had dialed it.
// All writes go through FreePBX's own code paths, the Asterisk DB, or FreePBX-owned custom
// dialplan files so they survive `fwconsole reload` (validated live on FreePBX 16 and 17).
// --------------------------------------------------------------------------------------

// ---- Credential guards ----------------------------------------------------------------

export function requireGraphqlCreds(settings) {
  if (!settings?.graphql_client_id || !settings?.graphql_client_secret) {
    return { ok: false, error: 'GraphQL API credentials are required. Configure them in FreePBX Integration settings.' };
  }
  const host = settings.graphql_host || settings.ssh_host || settings.host || '';
  if (!host) return { ok: false, error: 'No FreePBX host configured for GraphQL API.' };
  return { ok: true };
}

export function requireSshCreds(settings) {
  if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
    return { ok: false, error: 'SSH credentials are required. Configure them in FreePBX Integration settings.' };
  }
  return { ok: true };
}

// ---- SSH / SQL primitives -------------------------------------------------------------

export function sshExec(conn, command, timeoutMs = 30000) {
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

export function sshConnect(settings) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    const sshConfig = FreePbxSshService.getSshConfig(settings);
    conn.on('ready', () => resolve(conn));
    conn.on('error', reject);
    conn.connect(sshConfig);
  });
}

export function shellEscape(value) {
  return `'${String(value ?? '').replace(/'/g, `'\"'\"'`)}'`;
}

export function escapeSql(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function mysqlQuery(conn, sql, timeoutMs = 30000) {
  const cmd = `mysql -u root asterisk -B -N -e ${shellEscape(sql)}`;
  const result = await sshExec(conn, cmd, timeoutMs);
  if (result.code !== 0) {
    throw new Error(result.stderr || result.stdout || 'MySQL command failed');
  }
  return result.stdout;
}

export function generateSipSecret() {
  // url-safe alphanumeric-ish; safe for PJSIP auth password and query strings.
  return crypto.randomBytes(24).toString('base64url');
}

export function normalizeExtension(value, fallback) {
  const v = String(value ?? '').trim() || String(fallback ?? '').trim();
  if (!/^\d{2,8}$/.test(v)) {
    throw Object.assign(new Error('A numeric webphone extension (2-8 digits) is required.'), { statusCode: 400 });
  }
  return v;
}

export function safeParseJson(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return null; }
}

/** Run a PHP script against the bootstrapped FreePBX instance over SSH (quoting-safe). */
export async function runFreepbxPhp(conn, phpSource, timeoutMs = 130000) {
  const b64 = Buffer.from(phpSource, 'utf8').toString('base64');
  const tmp = `/tmp/wc_fpbx_${Date.now()}_${Math.floor(Math.random() * 1e6)}.php`;
  const cmd = `echo ${b64} | base64 -d > ${tmp} && php ${tmp} 2>&1; rc=$?; rm -f ${tmp}; exit $rc`;
  return sshExec(conn, cmd, timeoutMs);
}

// ---- Pairing primitives ---------------------------------------------------------------

/** Read a desk extension's current Follow-Me config so pairing can be cleanly reverted. */
export async function readFollowMe(conn, deskExt, webphoneExt) {
  const res = await sshExec(conn, `asterisk -rx "database show AMPUSER/${deskExt}/followme"`, 15000);
  const out = res.stdout || '';
  const get = (k) => {
    const m = out.match(new RegExp(`/followme/${k}\\s*:\\s*(\\S.*?)\\s*$`, 'm'));
    return m ? m[1].trim() : '';
  };
  let grplist = get('grplist');
  // Never record our own webphone extension as part of the desk extension's "original" list.
  if (grplist && webphoneExt) {
    grplist = grplist.split('-').filter((x) => x && x !== String(webphoneExt)).join('-');
  }
  return {
    existed: /\/followme\//.test(out),
    ddial: get('ddial'),
    strategy: get('strategy'),
    grplist,
    prering: get('prering'),
    grptime: get('grptime'),
  };
}

// ---- Outbound CID masquerade hook (reload-safe custom dialplan) -----------------------
//
// FreePBX's CID Num Alias only rewrites caller ID for INTERNAL calls. On OUTBOUND calls the
// webphone would present its own extension number, which CID-restricted outbound routes
// reject. We fix this with a small [from-internal-custom] hook, which FreePBX includes via
// from-internal-xfer BEFORE the outbound routes and `bad-number`. The entry is CID-matched
// to the webphone extension, so it only ever affects the webphone's own calls.
//
// IMPORTANT — why the rewrite happens in a dedicated helper context and not inline:
// Asterisk re-evaluates extension matching (EXTEN + CALLERID) on EVERY priority. If we did
//   exten => _X./<webrtc>,1,Set(CALLERID(num)=<desk>)
//   exten => _X./<webrtc>,n,Goto(from-internal,${EXTEN},1)
// then priority 1 changes CALLERID(num), so on priority 2 the CID-matched pattern no longer
// matches and the `Goto` is never reached. Asterisk instead falls through to whatever else
// matches ${EXTEN} at priority 2: for an EXTERNAL number that happens to be the outbound
// route (so it worked by luck), but for an INTERNAL extension it is `ext-local` — which
// bypasses `ext-findmefollow` (Follow-Me), so calls FROM a webphone would ring only the desk
// device and never the paired webphone. That broke webphone-to-webphone and voicemail.
//
// The fix: the CID-matched entry only JUMPS (no CID change) into a per-webphone helper
// context whose pattern is NOT CID-matched, so the Set+Goto there are both reliably reached:
//   [from-internal-custom]
//   exten => _X./<webrtc>,1,Goto(wisecall-wp-<webrtc>,${EXTEN},1)
//   [wisecall-wp-<webrtc>]
//   exten => _X.,1,Set(CALLERID(num)=<desk>)
//   exten => _X.,n,Goto(from-internal,${EXTEN},1)
// On re-entry CALLERID(num) is the desk extension, so the webphone's extension no longer
// matches this hook (no loop) and the call routes exactly as if the desk extension had
// dialed: internal numbers go through Follow-Me (ringing the paired webphone), external
// numbers match the CID-restricted outbound route. This is dialplan-agnostic, so it works
// for any current or future pairing. We own one marker-delimited region of the file and
// regenerate it wholesale, so the operation is idempotent and never disturbs other custom
// dialplan a customer may have added.

const WEBPHONE_CUSTOM_CONF = '/etc/asterisk/extensions_custom.conf';
const WEBPHONE_HOOK_BEGIN = '; ===== WISECALL WEBPHONE OUTBOUND CID — managed block, do not edit by hand (BEGIN) =====';
const WEBPHONE_HOOK_END = '; ===== WISECALL WEBPHONE OUTBOUND CID — managed block (END) =====';

/** Build the managed [from-internal-custom] region for the given webrtc->desk pairings. */
export function buildWebphoneHookRegion(pairs) {
  if (!pairs.length) return '';
  const lines = [WEBPHONE_HOOK_BEGIN, '[from-internal-custom]'];
  // CID-matched entry points: only jump (no CID change) into the per-webphone helper context.
  for (const { webrtcExt, deskExt } of pairs) {
    lines.push(
      `; webphone ${webrtcExt} places calls as desk extension ${deskExt}`,
      `exten => _X./${webrtcExt},1,Goto(wisecall-wp-${webrtcExt},\${EXTEN},1)`,
    );
  }
  // Per-webphone helper contexts: rewrite CID under a non-CID pattern, then re-enter normally.
  for (const { webrtcExt, deskExt } of pairs) {
    lines.push(
      '',
      `[wisecall-wp-${webrtcExt}]`,
      `exten => _X.,1,Set(CALLERID(num)=${deskExt})`,
      `exten => _X.,n,Goto(from-internal,\${EXTEN},1)`,
    );
  }
  lines.push(WEBPHONE_HOOK_END, '');
  return lines.join('\n');
}

/** Parse the managed region out of extensions_custom.conf: returns existing pairs + file sans region. */
export function parseWebphoneHookRegion(fileContent) {
  const text = String(fileContent || '');
  const begin = text.indexOf(WEBPHONE_HOOK_BEGIN);
  if (begin === -1) return { pairs: [], without: text.trim() };
  const endMarker = text.indexOf(WEBPHONE_HOOK_END, begin);
  const endsAt = endMarker === -1 ? text.length : endMarker + WEBPHONE_HOOK_END.length;
  const region = text.slice(begin, endsAt);
  const without = (text.slice(0, begin) + text.slice(endsAt)).replace(/\n{3,}/g, '\n\n').trim();
  const pairs = [];
  // Each pair owns a helper context [wisecall-wp-<webrtc>] whose first line sets the desk CID.
  const re = /\[wisecall-wp-(\d+)\]\s+exten\s*=>\s*_X\.,1,Set\(CALLERID\(num\)=(\d+)\)/g;
  let m;
  while ((m = re.exec(region))) pairs.push({ webrtcExt: m[1], deskExt: m[2] });
  return { pairs, without };
}

/**
 * Add or remove one webphone's outbound-CID hook in extensions_custom.conf (idempotent).
 * Does NOT reload — callers batch a single `fwconsole reload`. Returns the resulting pairs.
 */
export async function setWebphoneOutboundHook(conn, { addWebrtcExt, addDeskExt, removeWebrtcExt } = {}) {
  const current = await sshExec(conn, `cat ${WEBPHONE_CUSTOM_CONF} 2>/dev/null`, 15000)
    .then((r) => r.stdout)
    .catch(() => '');
  const { pairs, without } = parseWebphoneHookRegion(current);

  const drop = new Set();
  if (removeWebrtcExt != null) drop.add(String(removeWebrtcExt));
  if (addWebrtcExt != null) drop.add(String(addWebrtcExt)); // de-dupe before re-adding
  let next = pairs.filter((p) => !drop.has(String(p.webrtcExt)));
  if (addWebrtcExt != null && addDeskExt != null) {
    next.push({ webrtcExt: String(addWebrtcExt), deskExt: String(addDeskExt) });
  }
  next.sort((a, b) => String(a.webrtcExt).localeCompare(String(b.webrtcExt)));

  const region = buildWebphoneHookRegion(next);
  const body = `${[without, region].filter(Boolean).join('\n\n').trim()}\n`;
  const b64 = Buffer.from(body, 'utf8').toString('base64');
  const res = await sshExec(conn, `echo ${b64} | base64 -d > ${WEBPHONE_CUSTOM_CONF}`, 15000);
  if (res.code !== 0) throw new Error(res.stderr || 'Failed to write extensions_custom.conf');
  return next;
}

/** Apply pairing: Follow-Me ring-all on the desk ext + CID Num/Name aliases + mirrored name. */
export async function applyPairing(conn, deskExt, webphoneExt, deskName) {
  const steps = [];

  const fmPhp = `<?php
require "/etc/freepbx.conf";
ini_set("display_errors", 1); error_reporting(E_ERROR | E_PARSE);
$fm = FreePBX::Create()->Findmefollow;
$fm->update("${deskExt}", array("ddial" => "", "strategy" => "ringall", "grplist" => array("${deskExt}", "${webphoneExt}"), "pre_ring" => "0"));
echo "FM_OK\\n";
`;
  const fmRes = await runFreepbxPhp(conn, fmPhp);
  const fmOk = (fmRes.stdout || '').includes('FM_OK');
  steps.push({ step: 'followme_ringall', ok: fmOk, detail: fmOk ? `${deskExt} rings ${deskExt} & ${webphoneExt}` : (fmRes.stdout || '').slice(0, 300) });

  // CID Num Alias: internal calls from the webphone present the desk extension's NUMBER.
  const cidRes = await sshExec(conn, `asterisk -rx "database put AMPUSER ${webphoneExt}/cidnum ${deskExt}"`, 15000);
  const cidOk = /Updated database successfully/i.test(cidRes.stdout || '');
  steps.push({ step: 'cid_num_alias', ok: cidOk, detail: cidOk ? `cidnum=${deskExt}` : (cidRes.stdout || '').slice(0, 200) });

  // Outbound CID masquerade: EXTERNAL calls bypass the CID Num Alias above, so install the
  // custom-dialplan hook that rewrites CALLERID(num) to the desk ext for the webphone's
  // outbound calls (makes CID-restricted outbound routes match). Picked up by the caller's reload.
  let hookOk = true;
  let hookErr;
  try {
    await setWebphoneOutboundHook(conn, { addWebrtcExt: webphoneExt, addDeskExt: deskExt });
  } catch (e) { hookOk = false; hookErr = e.message; }
  steps.push({ step: 'outbound_cid_hook', ok: hookOk, detail: hookOk ? `${webphoneExt} dials out as ${deskExt}` : hookErr });

  if (deskName) {
    // CID Name Alias: the NAME shown on internal calls is driven by astdb
    // AMPUSER/<ext>/cidname (FreePBX macro-user-callerid), NOT by users.name. This is the
    // reload-safe lever that actually changes what the desk phone displays.
    const safeName = String(deskName).replace(/["\n\r]/g, '').trim();
    const nameCmd = `database put AMPUSER ${webphoneExt}/cidname "${safeName}"`;
    const nameRes = await sshExec(conn, `asterisk -rx ${shellEscape(nameCmd)}`, 15000);
    const nameOk = /Updated database successfully/i.test(nameRes.stdout || '');

    // Keep the stored records in sync so the FreePBX GUI and the device's own caller-ID
    // string match the alias too (defense-in-depth; cidname above is what's presented).
    let sqlOk = true;
    let sqlErr;
    try {
      await mysqlQuery(conn, `UPDATE users SET name='${escapeSql(deskName)}' WHERE extension='${escapeSql(webphoneExt)}'`);
      await mysqlQuery(conn, `UPDATE devices SET description='${escapeSql(deskName)}' WHERE id='${escapeSql(webphoneExt)}'`);
      await mysqlQuery(conn, `UPDATE sip SET data='${escapeSql(deskName)}' WHERE id='${escapeSql(webphoneExt)}' AND keyword='callerid'`);
    } catch (e) { sqlOk = false; sqlErr = e.message; }

    steps.push({ step: 'cid_name_alias', ok: nameOk, detail: nameOk ? `cidname=${safeName}` : (nameRes.stdout || '').slice(0, 200) });
    steps.push({ step: 'mirror_name', ok: sqlOk, detail: sqlOk ? deskName : sqlErr });
  }
  return steps;
}

/** Revert pairing: restore the desk ext's Follow-Me, drop the CID aliases + mirrored name. */
export async function clearPairing(conn, webphoneExt, prevFollowMe, deskExt) {
  const steps = [];

  if (deskExt) {
    let php;
    if (prevFollowMe && prevFollowMe.existed) {
      const ddialInput = String(prevFollowMe.ddial).trim() === 'DIRECT' ? '' : 'CHECKED';
      const strategy = /^[a-z0-9-]+$/i.test(prevFollowMe.strategy || '') ? prevFollowMe.strategy : 'ringallv2-prim';
      const listArr = String(prevFollowMe.grplist || deskExt).split('-').filter((x) => /^\d+$/.test(x));
      const listPhp = (listArr.length ? listArr : [String(deskExt)]).map((x) => `"${x}"`).join(', ');
      const prering = /^\d+$/.test(String(prevFollowMe.prering)) ? String(prevFollowMe.prering) : '0';
      const grptime = /^\d+$/.test(String(prevFollowMe.grptime)) ? String(prevFollowMe.grptime) : '20';
      php = `<?php
require "/etc/freepbx.conf";
ini_set("display_errors", 1); error_reporting(E_ERROR | E_PARSE);
$fm = FreePBX::Create()->Findmefollow;
$fm->update("${deskExt}", array("ddial" => "${ddialInput}", "strategy" => "${strategy}", "grplist" => array(${listPhp}), "pre_ring" => "${prering}", "grptime" => "${grptime}"));
echo "FM_RESTORED\\n";
`;
    } else {
      php = `<?php
require "/etc/freepbx.conf";
ini_set("display_errors", 1); error_reporting(E_ERROR | E_PARSE);
$fm = FreePBX::Create()->Findmefollow;
$fm->del("${deskExt}");
echo "FM_RESTORED\\n";
`;
    }
    const r = await runFreepbxPhp(conn, php);
    const ok = (r.stdout || '').includes('FM_RESTORED');
    steps.push({ step: 'restore_followme', ok, detail: ok ? String(deskExt) : (r.stdout || '').slice(0, 300) });
  }

  // Remove the outbound CID masquerade hook for this webphone extension.
  let hookOk = true;
  let hookErr;
  try {
    await setWebphoneOutboundHook(conn, { removeWebrtcExt: webphoneExt });
  } catch (e) { hookOk = false; hookErr = e.message; }
  steps.push({ step: 'remove_outbound_cid_hook', ok: hookOk, detail: hookErr });

  // Reset the CID Num + Name aliases back to the webphone's own identity.
  const cidRes = await sshExec(conn, `asterisk -rx "database put AMPUSER ${webphoneExt}/cidnum ${webphoneExt}"`, 15000);
  steps.push({ step: 'reset_cid_alias', ok: /Updated database successfully/i.test(cidRes.stdout || '') });

  const nameRes = await sshExec(conn, `asterisk -rx ${shellEscape(`database put AMPUSER ${webphoneExt}/cidname "WiseCall Webphone"`)}`, 15000);
  steps.push({ step: 'reset_cid_name', ok: /Updated database successfully/i.test(nameRes.stdout || '') });

  try {
    await mysqlQuery(conn, `UPDATE users SET name='WiseCall Webphone' WHERE extension='${escapeSql(webphoneExt)}'`);
    await mysqlQuery(conn, `UPDATE devices SET description='WiseCall Webphone' WHERE id='${escapeSql(webphoneExt)}'`);
    await mysqlQuery(conn, `UPDATE sip SET data='WiseCall Webphone' WHERE id='${escapeSql(webphoneExt)}' AND keyword='callerid'`);
    steps.push({ step: 'restore_name', ok: true });
  } catch (e) {
    steps.push({ step: 'restore_name', ok: false, detail: e.message });
  }
  return steps;
}

// ---- Ring-group membership pairing ----------------------------------------------------
//
// Ring groups bypass the desk extension's Follow-Me: members are dialed as devices directly
// (macro-dial), so a paired webphone would NOT ring on ring-group calls unless we also add
// the webphone's dedicated extension to the group's member list. FreePBX stores that list in
// ringgroups.grplist as a DASH-separated string (e.g. "201-200"); a comma there is wrong and
// breaks member expansion (the generated dialplan turns a comma into a macro-arg separator,
// so later members never ring). We therefore treat grplist as a derived value: strip any
// known webphone (webrtc) extension, then re-add it immediately AFTER its desk extension for
// every member that currently has a webphone. The transform is idempotent (strip-then-re-add)
// so it never leaves orphans or duplicates, and it always emits the correct dash delimiter.

/** Build desk->webrtc expansion map + the set of webrtc exts to strip from a member list. */
function buildPairMaps(pairs = [], extraStrip = []) {
  const expand = new Map();
  const strip = new Set();
  for (const p of pairs) {
    const desk = String(p?.deskExt ?? '').trim();
    const webrtc = String(p?.webrtcExt ?? '').trim();
    if (desk && webrtc) { expand.set(desk, webrtc); strip.add(webrtc); }
  }
  for (const w of extraStrip) { const s = String(w ?? '').trim(); if (s) strip.add(s); }
  return { expand, strip };
}

/**
 * Normalize a ring-group member list for the given webphone pairs. Tolerates both '-' and ','
 * as input delimiters (the WiseCall GUI historically wrote commas) and always emits a
 * dash-delimited list. Strips known webrtc exts, then inserts each enabled member's webrtc ext
 * immediately after it. Non-extension tokens (e.g. external targets like "18005551212#") are
 * preserved untouched. `extraStrip` removes additional webrtc exts without re-adding them
 * (used when disabling a webphone).
 */
export function normalizeRingGroupGrplist(grplist, pairs = [], extraStrip = []) {
  const { expand, strip } = buildPairMaps(pairs, extraStrip);
  const tokens = String(grplist || '').split(/[-,]/).map((t) => t.trim()).filter(Boolean);
  const out = [];
  const added = new Set();
  for (const tok of tokens) {
    if (strip.has(tok)) continue;            // drop any existing shadow ext
    out.push(tok);                           // keep the member as-is
    const webrtc = expand.get(tok);          // re-add its webphone ext right after it
    if (webrtc && !added.has(webrtc)) { out.push(webrtc); added.add(webrtc); }
  }
  return out.join('-');
}

/**
 * Rewrite every ring group's grplist on the PBX so it matches the given webphone pairs. Only
 * rows whose member list actually changes are updated. Does NOT reload — callers batch a
 * single `fwconsole reload`. Returns { changed: [grpnum, ...] }.
 */
export async function syncRingGroupMembership(conn, { pairs = [], extraStrip = [] } = {}) {
  const raw = await mysqlQuery(conn, 'SELECT grpnum, grplist FROM ringgroups', 15000).catch(() => '');
  if (!raw) return { changed: [] };
  const changed = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const grpnum = (tab === -1 ? line : line.slice(0, tab)).trim();
    const grplist = tab === -1 ? '' : line.slice(tab + 1);
    if (!grpnum) continue;
    const next = normalizeRingGroupGrplist(grplist, pairs, extraStrip);
    if (next !== String(grplist)) {
      await mysqlQuery(conn, `UPDATE ringgroups SET grplist='${escapeSql(next)}' WHERE grpnum='${escapeSql(grpnum)}'`, 15000);
      changed.push(grpnum);
    }
  }
  return { changed };
}

// ---- Diagnostics primitives -----------------------------------------------------------

/**
 * Direct TCP/TLS probe from the WiseCall server to the PBX wss port. Confirms reachability
 * and (for TLS) returns the peer certificate so we can surface its expiry.
 */
export function probeWss({ host, port, tls: useTls }, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const result = { reachable: false, tls: Boolean(useTls), certValidTo: null, error: null };
    let settled = false;
    const done = (socket) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch { /* noop */ }
      resolve(result);
    };

    if (useTls) {
      const socket = tls.connect({
        host,
        port,
        servername: host,
        rejectUnauthorized: false,
        timeout: timeoutMs,
      }, () => {
        result.reachable = true;
        const cert = socket.getPeerCertificate();
        if (cert && cert.valid_to) result.certValidTo = cert.valid_to;
        done(socket);
      });
      socket.on('timeout', () => { result.error = 'timeout'; done(socket); });
      socket.on('error', (err) => { result.error = err.message; done(socket); });
    } else {
      const socket = net.connect({ host, port, timeout: timeoutMs }, () => {
        result.reachable = true;
        done(socket);
      });
      socket.on('timeout', () => { result.error = 'timeout'; done(socket); });
      socket.on('error', (err) => { result.error = err.message; done(socket); });
    }
  });
}

/** Parse "pjsip show transports" to detect a ws/wss transport. */
export function hasWsTransport(output) {
  const text = String(output || '');
  return /Transport:\s+\S*\s+(wss?|ws)\b/i.test(text) || /\bwss?\b/i.test(text) && /Transport:/i.test(text);
}

/** Parse "pjsip show contacts" for a given extension being reachable/available. */
export function extensionOnline(output, ext) {
  const text = String(output || '');
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('Contact:')) continue;
    const parts = t.split(/\s+/);
    const aor = (parts[1] || '').split('/')[0];
    if (aor === String(ext)) {
      return parts.some((p) => p === 'Avail' || p === 'Available');
    }
  }
  return false;
}

/** Extract open ports reachable from the external zone from `iptables -S`. */
export function parseExternalPorts(iptablesRules) {
  const lines = String(iptablesRules || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const rulesByChain = new Map();
  const chainNames = new Set();
  for (const line of lines) {
    if (line.startsWith('-N ')) { const n = line.slice(3).trim(); if (n) chainNames.add(n); }
    if (line.startsWith('-A ')) {
      const parts = line.split(/\s+/);
      const chain = parts[1];
      if (!rulesByChain.has(chain)) rulesByChain.set(chain, []);
      rulesByChain.get(chain).push(line);
    }
  }
  const extractPorts = (rule) => {
    const protoMatch = rule.match(/\s-p\s+(tcp|udp)\b/i);
    const proto = protoMatch ? protoMatch[1].toLowerCase() : null;
    if (!proto) return [];
    const found = [];
    const dportMatch = rule.match(/\s--dport\s+(\d+)(?::(\d+))?\b/);
    if (dportMatch) { found.push({ start: Number(dportMatch[1]), end: Number(dportMatch[2] || dportMatch[1]), proto }); return found; }
    const dportsMatch = rule.match(/\s--dports\s+([0-9,]+)\b/);
    if (dportsMatch) {
      for (const p of dportsMatch[1].split(',').map((x) => x.trim()).filter(Boolean)) {
        found.push({ start: Number(p), end: Number(p), proto });
      }
    }
    return found;
  };
  const jumpTarget = (rule) => { const m = rule.match(/\s-j\s+([A-Za-z0-9_.-]+)\b/); return m ? m[1] : null; };
  // Entry chains: zone-external (per-zone services) and fpbxfirewall (global ACCEPTs such
  // as the fpbx-rtp media range, which is not gated per zone).
  const entryChains = ['zone-external', 'fpbxfirewall'].filter((c) => chainNames.has(c) || rulesByChain.has(c));
  if (entryChains.length === 0) return [];
  const visited = new Set();
  const stack = [...entryChains];
  const ranges = [];
  while (stack.length) {
    const chain = stack.pop();
    if (!chain || visited.has(chain)) continue;
    visited.add(chain);
    for (const rule of (rulesByChain.get(chain) || [])) {
      const target = jumpTarget(rule);
      if (!target) continue;
      if (target === 'ACCEPT') { for (const r of extractPorts(rule)) ranges.push(r); continue; }
      if (chainNames.has(target) || rulesByChain.has(target)) stack.push(target);
    }
  }
  return ranges;
}

export function portInRanges(ranges, port, proto) {
  return ranges.some((r) => (!proto || r.proto === proto) && port >= r.start && port <= r.end);
}

export function rangeCoveredInRanges(ranges, start, end, proto) {
  // true if the whole [start,end] is covered by a single accepted udp range
  return ranges.some((r) => (!proto || r.proto === proto) && r.start <= start && r.end >= end);
}

// ---- Reusable step builders (operate on an open SSH connection) -----------------------

/** Build the FreePBX http_custom.conf WSS-enable shell script. */
function buildEnableWssScript(wsPort) {
  return [
    'f=/etc/asterisk/http_custom.conf',
    'touch "$f"',
    `for kv in "enabled=yes" "bindaddr=0.0.0.0" "tlsenable=yes" "tlsbindaddr=0.0.0.0:${wsPort}"; do`,
    '  key="${kv%%=*}"',
    '  if grep -qiE "^[[:space:]]*${key}[[:space:]]*=" "$f"; then',
    '    sed -i -E "s|^[[:space:]]*${key}[[:space:]]*=.*|${kv}|I" "$f"',
    '  else',
    '    echo "$kv" >> "$f"',
    '  fi',
    'done',
    'h=/etc/asterisk/http.conf',
    'grep -q "http_custom.conf" "$h" 2>/dev/null || echo "#include http_custom.conf" >> "$h"',
    'echo OK',
  ].join('\n');
}

/**
 * Create (if missing) the webrtc pjsip extension, set its secret, enable webrtc + no
 * direct media, and ensure the Asterisk HTTPS/WSS server is listening. Does NOT reload.
 */
export async function provisionExtensionSteps(conn, settings, { webrtcExt, secret, deskName }) {
  const steps = [];
  const wsPort = Number(settings.webphone_ws_port) || 8089;

  let existed = false;
  try { await FreepbxGraphqlService.fetchExtension(settings, webrtcExt); existed = true; } catch { existed = false; }
  if (!existed) {
    await FreepbxGraphqlService.addExtension(settings, {
      extensionId: webrtcExt,
      name: deskName || 'WiseCall Webphone',
      vmEnable: false,
    });
  }
  steps.push({ step: 'extension', ok: true, detail: existed ? 'already existed' : 'created' });

  await mysqlQuery(conn, `INSERT INTO sip (id, keyword, data, flags) VALUES ('${escapeSql(webrtcExt)}', 'secret', '${escapeSql(secret)}', 0) ON DUPLICATE KEY UPDATE data='${escapeSql(secret)}'`);
  steps.push({ step: 'secret', ok: true });

  await mysqlQuery(conn, `INSERT INTO sip (id, keyword, data, flags) VALUES ('${escapeSql(webrtcExt)}', 'webrtc', 'yes', 0) ON DUPLICATE KEY UPDATE data='yes'`);
  await mysqlQuery(conn, `INSERT INTO sip (id, keyword, data, flags) VALUES ('${escapeSql(webrtcExt)}', 'direct_media', 'no', 0) ON DUPLICATE KEY UPDATE data='no'`);
  steps.push({ step: 'enable_webrtc', ok: true });

  const httpRes = await sshExec(conn, buildEnableWssScript(wsPort), 20000);
  steps.push({ step: 'enable_wss', ok: httpRes.stdout.includes('OK'), detail: httpRes.stdout.includes('OK') ? undefined : (httpRes.stderr || httpRes.stdout) });

  return steps;
}

/** Delete a pjsip extension via GraphQL (Core PHP fallback). Does NOT reload. */
export async function deleteExtensionSteps(conn, settings, { webrtcExt }) {
  const steps = [];
  let deleted = false;
  const gql = requireGraphqlCreds(settings);
  if (gql.ok) {
    try {
      await FreepbxGraphqlService.deleteExtension(settings, webrtcExt);
      deleted = true;
      steps.push({ step: 'delete_extension', ok: true, detail: `deleted ${webrtcExt} (graphql)` });
    } catch (e) {
      steps.push({ step: 'delete_extension_graphql', ok: false, detail: e.message });
    }
  }
  if (!deleted) {
    const php = `<?php
require "/etc/freepbx.conf";
ini_set("display_errors", 1); error_reporting(E_ERROR | E_PARSE);
$core = FreePBX::Create()->Core;
try { $core->delDevice("${webrtcExt}", true); } catch (\\Exception $e) {}
try { $core->delUser("${webrtcExt}"); } catch (\\Exception $e) {}
echo "DEL_OK\\n";
`;
    const r = await runFreepbxPhp(conn, php);
    deleted = (r.stdout || '').includes('DEL_OK');
    steps.push({ step: 'delete_extension', ok: deleted, detail: deleted ? `deleted ${webrtcExt} (core)` : (r.stdout || '').slice(0, 300) });
  }
  return steps;
}

// ---- High-level orchestrators (own their SSH connection + single reload) --------------

/**
 * Enable the webphone for a desk extension: provision the derived webrtc extension and pair
 * it (ring-all + CID aliases). Returns { steps, capturedFollowMe } where capturedFollowMe is
 * the desk extension's ORIGINAL Follow-Me state, to be stored for a clean later teardown.
 */
export async function enableWebphoneForExtension(settings, { webrtcExt, secret, deskExt, deskName, ringGroupPairs }) {
  const conn = await sshConnect(settings);
  try {
    const steps = [];
    const provSteps = await provisionExtensionSteps(conn, settings, { webrtcExt, secret, deskName });
    steps.push(...provSteps);

    // Capture the desk extension's original Follow-Me BEFORE we modify it.
    const capturedFollowMe = await readFollowMe(conn, deskExt, webrtcExt);

    const pairSteps = await applyPairing(conn, deskExt, webrtcExt, deskName);
    steps.push(...pairSteps);

    // Ring groups bypass Follow-Me, so also mirror the webphone into any ring group the desk
    // extension belongs to. `ringGroupPairs` is the full post-enable pair set for the account
    // (passed by the caller), making this a self-healing reconcile rather than a blind add.
    try {
      const pairs = Array.isArray(ringGroupPairs) && ringGroupPairs.length
        ? ringGroupPairs
        : [{ deskExt: String(deskExt), webrtcExt: String(webrtcExt) }];
      const { changed } = await syncRingGroupMembership(conn, { pairs });
      steps.push({ step: 'ring_group_membership', ok: true, detail: changed.length ? `updated ${changed.join(', ')}` : 'no ring groups affected' });
    } catch (e) {
      steps.push({ step: 'ring_group_membership', ok: false, detail: e.message });
    }

    const reloadRes = await sshExec(conn, 'fwconsole reload 2>&1', 120000);
    steps.push({ step: 'reload', ok: reloadRes.code === 0, detail: reloadRes.code === 0 ? undefined : (reloadRes.stderr || reloadRes.stdout)?.slice(0, 300) });

    return { steps, capturedFollowMe };
  } finally {
    try { conn.end(); } catch { /* noop */ }
  }
}

/**
 * Disable the webphone for a desk extension: restore the desk extension's Follow-Me, delete
 * the webrtc extension, reload, and purge its Asterisk DB keys.
 */
export async function disableWebphoneForExtension(settings, { webrtcExt, deskExt, prevFollowMe, ringGroupPairs }) {
  const conn = await sshConnect(settings);
  try {
    const steps = [];
    if (deskExt) {
      const clearSteps = await clearPairing(conn, webrtcExt, prevFollowMe, deskExt);
      steps.push(...clearSteps.map((s) => ({ ...s, step: `unpair_${s.step}` })));
    }

    // Remove this webphone's extension from every ring group (never re-add it). Any OTHER
    // webphone pairs that remain enabled are preserved via `ringGroupPairs`.
    try {
      const pairs = Array.isArray(ringGroupPairs) ? ringGroupPairs : [];
      const { changed } = await syncRingGroupMembership(conn, { pairs, extraStrip: [webrtcExt] });
      steps.push({ step: 'ring_group_membership', ok: true, detail: changed.length ? `removed from ${changed.join(', ')}` : 'no ring groups affected' });
    } catch (e) {
      steps.push({ step: 'ring_group_membership', ok: false, detail: e.message });
    }

    const delSteps = await deleteExtensionSteps(conn, settings, { webrtcExt });
    steps.push(...delSteps);

    const reloadRes = await sshExec(conn, 'fwconsole reload 2>&1', 120000);
    steps.push({ step: 'reload', ok: reloadRes.code === 0, detail: reloadRes.code === 0 ? undefined : (reloadRes.stderr || reloadRes.stdout)?.slice(0, 300) });

    await sshExec(conn, `asterisk -rx "database deltree AMPUSER/${webrtcExt}"`, 15000).catch(() => {});
    steps.push({ step: 'astdb_cleanup', ok: true });

    return { steps };
  } finally {
    try { conn.end(); } catch { /* noop */ }
  }
}

/**
 * Keep the webrtc extension's presented name in sync with the desk extension's display name
 * (CID Name alias + mirrored records). Returns { steps }.
 */
export async function renameWebphoneForExtension(settings, { webrtcExt, newName }) {
  const conn = await sshConnect(settings);
  try {
    const steps = [];
    const safeName = String(newName ?? '').replace(/["\n\r]/g, '').trim();
    const nameCmd = `database put AMPUSER ${webrtcExt}/cidname "${safeName}"`;
    const nameRes = await sshExec(conn, `asterisk -rx ${shellEscape(nameCmd)}`, 15000);
    steps.push({ step: 'cid_name_alias', ok: /Updated database successfully/i.test(nameRes.stdout || ''), detail: `cidname=${safeName}` });

    try {
      await mysqlQuery(conn, `UPDATE users SET name='${escapeSql(newName)}' WHERE extension='${escapeSql(webrtcExt)}'`);
      await mysqlQuery(conn, `UPDATE devices SET description='${escapeSql(newName)}' WHERE id='${escapeSql(webrtcExt)}'`);
      await mysqlQuery(conn, `UPDATE sip SET data='${escapeSql(newName)}' WHERE id='${escapeSql(webrtcExt)}' AND keyword='callerid'`);
      steps.push({ step: 'mirror_name', ok: true, detail: newName });
    } catch (e) {
      steps.push({ step: 'mirror_name', ok: false, detail: e.message });
    }

    const reloadRes = await sshExec(conn, 'fwconsole reload 2>&1', 120000);
    steps.push({ step: 'reload', ok: reloadRes.code === 0, detail: reloadRes.code === 0 ? undefined : (reloadRes.stderr || reloadRes.stdout)?.slice(0, 300) });

    return { steps };
  } finally {
    try { conn.end(); } catch { /* noop */ }
  }
}

/**
 * Account-wide (extension-agnostic) PBX readiness checks for the webphone: websocket
 * modules, the /ws endpoint, the public HTTPS binding, wss reachability + cert, and the
 * RTP range. Used by the settings-page diagnostics in the per-extension model.
 */
export async function diagnoseInfra(settings) {
  const host = settings.webphone_ws_host || settings.ssh_host || settings.graphql_host || settings.host || '';
  const wsPort = Number(settings.webphone_ws_port) || 8089;
  const wsTls = settings.webphone_ws_tls !== false;
  const rtpStart = Number(settings.webphone_rtp_start) || 10000;
  const rtpEnd = Number(settings.webphone_rtp_end) || 20000;

  const conn = await sshConnect(settings);
  let modulesRes = { stdout: '' };
  let httpRes = { stdout: '' };
  let iptablesRes = { stdout: '' };
  try {
    [modulesRes, httpRes, iptablesRes] = await Promise.all([
      sshExec(conn, 'asterisk -rx "module show like websocket" 2>&1', 10000).catch(() => ({ stdout: '' })),
      sshExec(conn, 'asterisk -rx "http show status" 2>&1', 10000).catch(() => ({ stdout: '' })),
      sshExec(conn, 'iptables -S 2>/dev/null || echo "NO_IPTABLES"', 10000).catch(() => ({ stdout: '' })),
    ]);
  } finally {
    try { conn.end(); } catch { /* noop */ }
  }

  const wssProbe = host ? await probeWss({ host, port: wsPort, tls: wsTls }) : { reachable: false, error: 'no host configured' };
  const externalRanges = parseExternalPorts(iptablesRes.stdout);
  const modulesText = String(modulesRes.stdout || '');
  const httpText = String(httpRes.stdout || '');

  const checks = [];
  const push = (id, label, status, detail) => checks.push({ id, label, status, detail: detail || null });

  const wsModOk = /res_http_websocket/.test(modulesText) && /res_pjsip_transport_websocket/.test(modulesText);
  push('websocket_modules', 'WebSocket modules loaded', wsModOk ? 'pass' : 'fail',
    wsModOk ? undefined : 'res_http_websocket / res_pjsip_transport_websocket not loaded');

  const wsEndpointOk = /\/ws\b/.test(httpText) && /WebSocket/i.test(httpText);
  push('websocket_endpoint', 'WebSocket endpoint (/ws) enabled', wsEndpointOk ? 'pass' : 'fail',
    wsEndpointOk ? undefined : '/ws not enabled on the Asterisk HTTP server');

  const httpsBound = /HTTPS Server Enabled/i.test(httpText);
  const publicBind = /0\.0\.0\.0:/.test(httpText);
  push('http_tls', 'Asterisk HTTPS server bound publicly', (httpsBound && publicBind) ? 'pass' : (httpsBound ? 'warn' : 'fail'),
    (httpsBound && publicBind) ? undefined : (httpsBound ? 'HTTPS enabled but may be bound to localhost only' : 'HTTPS server not enabled'));

  push('wss_reachable', `wss reachable (${host}:${wsPort})`, wssProbe.reachable ? 'pass' : 'fail',
    wssProbe.reachable ? undefined : (wssProbe.error || 'not reachable'));

  if (wssProbe.certValidTo) {
    const exp = new Date(wssProbe.certValidTo);
    const days = Math.floor((exp.getTime() - Date.now()) / 86400000);
    if (Number.isFinite(days) && days > 30) push('cert_valid', 'PBX TLS certificate', 'pass', `valid until ${wssProbe.certValidTo}`);
    else if (Number.isFinite(days) && days > 0) push('cert_valid', 'PBX TLS certificate expiring soon', 'warn', `expires in ${days} day(s)`);
    else push('cert_valid', 'PBX TLS certificate expired (not required)', 'warn', `expired ${wssProbe.certValidTo}; the WiseCall proxy ignores the PBX cert and media uses DTLS fingerprints`);
  } else {
    push('cert_valid', 'PBX TLS certificate', wssProbe.reachable ? 'warn' : 'fail',
      wssProbe.reachable ? 'Could not read certificate' : 'wss not reachable');
  }

  if (externalRanges.length === 0) {
    push('rtp_ports', `RTP ports ${rtpStart}-${rtpEnd} open`, 'warn', 'Could not read firewall rules (iptables)');
  } else if (rangeCoveredInRanges(externalRanges, rtpStart, rtpEnd, 'udp')) {
    push('rtp_ports', `RTP ports ${rtpStart}-${rtpEnd} open`, 'pass');
  } else if (portInRanges(externalRanges, rtpStart, 'udp') || portInRanges(externalRanges, rtpEnd, 'udp')) {
    push('rtp_ports', `RTP ports ${rtpStart}-${rtpEnd} open`, 'warn', 'Only part of the RTP range appears open in the external zone');
  } else {
    push('rtp_ports', `RTP ports ${rtpStart}-${rtpEnd} open`, 'fail', 'RTP range not found open in the external firewall zone');
  }

  return { checks, host, wsPort, wsTls };
}
