import { FreepbxGraphqlService } from '../services/freepbx-graphql.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { Extension } from '../../../core/models/Extension.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';
import { config } from '../../../config/env.js';
import { signWebphoneToken } from '../../../core/services/webphone-signaling.service.js';
import {
  requireGraphqlCreds,
  requireSshCreds,
  sshExec,
  sshConnect,
  escapeSql,
  mysqlQuery,
  generateSipSecret,
  normalizeExtension,
  safeParseJson,
  runFreepbxPhp,
  readFollowMe,
  applyPairing,
  clearPairing,
  diagnoseInfra,
} from '../services/freepbx-webphone.service.js';

// --------------------------------------------------------------------------------------
// Webphone (WebRTC softphone) provisioning + diagnostics for a customer's FreePBX.
//
// All the PBX logic (SSH/SQL primitives, provisioning, pairing, and diagnostics) lives in
// ../services/freepbx-webphone.service.js and is shared with the per-extension flow in
// freepbx-extensions.controller.js. This controller exposes the account-wide HTTP endpoints.
// --------------------------------------------------------------------------------------

export class FreepbxWebphoneController {
  /**
   * POST /api/v1/integrations/freepbx/webphone/provision
   * Provision (or re-provision) the dedicated WebRTC extension and enable wss on the PBX.
   */
  static async provision(req, res, next) {
    let conn;
    try {
      await requirePermission(req, 'webphone_settings.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const gql = requireGraphqlCreds(settings);
      if (!gql.ok) return res.status(400).json({ success: false, error: gql.error });
      const ssh = requireSshCreds(settings);
      if (!ssh.ok) return res.status(400).json({ success: false, error: ssh.error });

      const extension = normalizeExtension(req.body?.extension, settings.webphone_extension || '9001');
      const secret = generateSipSecret();
      const wsPort = Number(settings.webphone_ws_port) || 8089;
      const steps = [];

      // 1) Ensure the extension exists (create via GraphQL if missing).
      let existed = false;
      try {
        await FreepbxGraphqlService.fetchExtension(settings, extension);
        existed = true;
      } catch { existed = false; }
      if (!existed) {
        await FreepbxGraphqlService.addExtension(settings, {
          extensionId: extension,
          name: 'WiseCall Webphone',
          vmEnable: false,
        });
      }
      steps.push({ step: 'extension', ok: true, detail: existed ? 'already existed' : 'created' });

      conn = await sshConnect(settings);

      // 2) Set a known SIP secret so the browser dialer can register. The GraphQL
      //    updateExtension path is unreliable right after creation ("no linked User
      //    Manager account"), so we write it directly: chan_pjsip stores the auth password
      //    in sip(id,'secret').
      await mysqlQuery(conn, `INSERT INTO sip (id, keyword, data, flags) VALUES ('${escapeSql(extension)}', 'secret', '${escapeSql(secret)}', 0) ON DUPLICATE KEY UPDATE data='${escapeSql(secret)}'`);
      steps.push({ step: 'secret', ok: true });

      // 3) Enable WebRTC on the dedicated extension (FreePBX GUI equivalent of
      //    Advanced -> Enable WebRTC Client = Yes). FreePBX's pjsip driver then derives
      //    dtls/avpf/ice/rtcp-mux + the ws transport at config-generation time. We do NOT
      //    pre-set the endpoint transport to avoid referencing a transport id that does
      //    not exist yet.
      await mysqlQuery(conn, `INSERT INTO sip (id, keyword, data, flags) VALUES ('${escapeSql(extension)}', 'webrtc', 'yes', 0) ON DUPLICATE KEY UPDATE data='yes'`);
      // WebRTC endpoints must NOT use direct media; Asterisk has to bridge/transcode media
      // between the browser (DTLS-SRTP) and the other leg.
      await mysqlQuery(conn, `INSERT INTO sip (id, keyword, data, flags) VALUES ('${escapeSql(extension)}', 'direct_media', 'no', 0) ON DUPLICATE KEY UPDATE data='no'`);
      steps.push({ step: 'enable_webrtc', ok: true });

      // 4) Ensure the Asterisk HTTP/WSS server listens publicly with TLS. http_custom.conf is
      //    the FreePBX-sanctioned [general] override include; we append only missing keys so
      //    existing customizations are preserved.
      const httpScript = [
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
      const httpRes = await sshExec(conn, httpScript, 20000);
      steps.push({ step: 'enable_wss', ok: httpRes.stdout.includes('OK'), detail: httpRes.stdout.includes('OK') ? undefined : (httpRes.stderr || httpRes.stdout) });

      // 5) If this account already has a desk-extension pairing, re-apply it so a
      //    re-provision does not drop the Follow-Me ring-all / CID alias. (The WiseCall
      //    signaling proxy IP is whitelisted during PBX onboarding, so no firewall step here.)
      if (settings.webphone_pair_enabled && settings.webphone_paired_extension) {
        try {
          const deskExt = String(settings.webphone_paired_extension);
          const nameOut = await mysqlQuery(conn, `SELECT name FROM users WHERE extension='${escapeSql(deskExt)}' LIMIT 1`);
          const pairSteps = await applyPairing(conn, deskExt, extension, (nameOut || '').trim());
          steps.push(...pairSteps);
        } catch (e) {
          steps.push({ step: 'reapply_pairing', ok: false, detail: e.message });
        }
      }

      // 6) Apply config (regenerate pjsip + reload http). This can take up to ~60s.
      const reloadRes = await sshExec(conn, 'fwconsole reload 2>&1', 120000);
      steps.push({ step: 'reload', ok: reloadRes.code === 0, detail: reloadRes.code === 0 ? undefined : (reloadRes.stderr || reloadRes.stdout)?.slice(0, 300) });

      conn.end();
      conn = null;

      // Persist settings (secret is encrypted at rest by AccountSettings).
      await AccountSettings.mergeFreepbxSettings(accountId, {
        webphone_enabled: true,
        webphone_extension: extension,
        webphone_sip_secret: secret,
        webphone_sip_domain: settings.webphone_sip_domain || settings.webphone_ws_host || settings.ssh_host || null,
        webphone_ws_host: settings.webphone_ws_host || settings.ssh_host || null,
        webphone_ws_port: wsPort,
        webphone_ws_tls: settings.webphone_ws_tls !== false,
        webphone_provisioned_at: new Date().toISOString(),
        webphone_status: 'provisioned',
      });

      logger.info({ accountId, extension }, 'Provisioned webphone extension');
      res.json({ data: { success: true, extension, steps } });
    } catch (error) {
      try { conn?.end(); } catch { /* noop */ }
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  /**
   * POST /api/v1/integrations/freepbx/webphone/deprovision
   * Remove the webphone from the PBX entirely: unpair (restoring the desk extension),
   * delete the dedicated WebRTC extension, and reset stored provisioning/pairing state.
   * Only the customer's own desk extension(s) remain on the PBX.
   */
  static async deprovision(req, res, next) {
    let conn;
    try {
      await requirePermission(req, 'webphone_settings.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const ssh = requireSshCreds(settings);
      if (!ssh.ok) return res.status(400).json({ success: false, error: ssh.error });

      const extension = settings.webphone_extension ? String(settings.webphone_extension) : '';
      const steps = [];

      if (extension) {
        conn = await sshConnect(settings);

        // 1) If paired, restore the desk extension FIRST so it is never left with a
        //    Follow-Me ring list pointing at an extension we are about to delete.
        if (settings.webphone_pair_enabled && settings.webphone_paired_extension) {
          try {
            const deskExt = String(settings.webphone_paired_extension);
            const prevFollowMe = safeParseJson(settings.webphone_pair_prev_followme);
            const clearSteps = await clearPairing(conn, extension, prevFollowMe, deskExt);
            steps.push(...clearSteps.map((s) => ({ ...s, step: `unpair_${s.step}` })));
          } catch (e) {
            steps.push({ step: 'unpair', ok: false, detail: e.message });
          }
        }

        // 2) Delete the extension. Prefer GraphQL (also removes the linked User Manager
        //    account); fall back to FreePBX Core over SSH if GraphQL is unavailable.
        let deleted = false;
        const gql = requireGraphqlCreds(settings);
        if (gql.ok) {
          try {
            await FreepbxGraphqlService.deleteExtension(settings, extension);
            deleted = true;
            steps.push({ step: 'delete_extension', ok: true, detail: `deleted ${extension} (graphql)` });
          } catch (e) {
            steps.push({ step: 'delete_extension_graphql', ok: false, detail: e.message });
          }
        }
        if (!deleted) {
          const php = `<?php
require "/etc/freepbx.conf";
ini_set("display_errors", 1); error_reporting(E_ERROR | E_PARSE);
$core = FreePBX::Create()->Core;
try { $core->delDevice("${extension}", true); } catch (\\Exception $e) {}
try { $core->delUser("${extension}"); } catch (\\Exception $e) {}
echo "DEL_OK\\n";
`;
          const r = await runFreepbxPhp(conn, php);
          deleted = (r.stdout || '').includes('DEL_OK');
          steps.push({ step: 'delete_extension', ok: deleted, detail: deleted ? `deleted ${extension} (core)` : (r.stdout || '').slice(0, 300) });
        }

        // 3) Regenerate config without the extension.
        const reloadRes = await sshExec(conn, 'fwconsole reload 2>&1', 120000);
        steps.push({ step: 'reload', ok: reloadRes.code === 0, detail: reloadRes.code === 0 ? undefined : (reloadRes.stderr || reloadRes.stdout)?.slice(0, 300) });

        // 4) Purge any leftover Asterisk DB keys (cidnum/cidname/followme) for the extension.
        await sshExec(conn, `asterisk -rx "database deltree AMPUSER/${extension}"`, 15000).catch(() => {});
        steps.push({ step: 'astdb_cleanup', ok: true });

        conn.end();
        conn = null;
      }

      // 5) Reset stored state: not provisioned, not paired, no secret. The chosen extension
      //    number is kept so a later re-provision recreates the same number by default.
      await AccountSettings.mergeFreepbxSettings(accountId, {
        webphone_enabled: false,
        webphone_status: 'deprovisioned',
        webphone_provisioned_at: null,
        webphone_sip_secret: null,
        webphone_pair_enabled: false,
        webphone_paired_extension: null,
        webphone_pair_prev_followme: null,
        webphone_paired_at: null,
      });

      logger.info({ accountId, extension }, 'Removed webphone extension from PBX');
      res.json({ data: { success: true, steps } });
    } catch (error) {
      try { conn?.end(); } catch { /* noop */ }
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  /**
   * POST /api/v1/integrations/freepbx/webphone/pair
   * Pair the webphone extension with a desk extension: ring together + present its caller ID.
   */
  static async pair(req, res, next) {
    let conn;
    try {
      await requirePermission(req, 'webphone_settings.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const ssh = requireSshCreds(settings);
      if (!ssh.ok) return res.status(400).json({ success: false, error: ssh.error });

      if (!settings.webphone_enabled || !settings.webphone_extension || !settings.webphone_provisioned_at) {
        return res.status(400).json({ success: false, error: 'Provision and enable the webphone before pairing.' });
      }
      const webphoneExt = String(settings.webphone_extension);
      const deskExt = String(req.body?.deskExtension ?? '').trim();
      if (!/^\d{2,8}$/.test(deskExt)) {
        return res.status(400).json({ success: false, error: 'A valid desk extension (2-8 digits) is required.' });
      }
      if (deskExt === webphoneExt) {
        return res.status(400).json({ success: false, error: 'The desk extension must be different from the webphone extension.' });
      }

      conn = await sshConnect(settings);

      // Validate the desk extension exists, and grab its display name to mirror.
      const nameOut = await mysqlQuery(conn, `SELECT name FROM users WHERE extension='${escapeSql(deskExt)}' LIMIT 1`);
      if (!nameOut || !nameOut.trim()) {
        conn.end(); conn = null;
        return res.status(400).json({ success: false, error: `Extension ${deskExt} was not found on this PBX.` });
      }
      const deskName = nameOut.trim();

      const steps = [];

      // If a different extension is currently paired, cleanly restore it first so switching
      // (e.g. 200 -> 201) never leaves the old desk extension ringing the webphone.
      const prevPairedExt = settings.webphone_paired_extension ? String(settings.webphone_paired_extension) : null;
      const prevFollowMe = safeParseJson(settings.webphone_pair_prev_followme);
      if (prevPairedExt && prevPairedExt !== deskExt) {
        const restoreSteps = await clearPairing(conn, webphoneExt, prevFollowMe, prevPairedExt);
        steps.push(...restoreSteps.map((s) => ({ ...s, step: `prev_${s.step}` })));
      }

      // Capture the desk extension's original Follow-Me state (unless we're re-applying the
      // same pairing, in which case keep the already-captured original).
      let captured;
      if (prevPairedExt === deskExt && prevFollowMe) {
        captured = prevFollowMe;
      } else {
        captured = await readFollowMe(conn, deskExt, webphoneExt);
      }

      const applySteps = await applyPairing(conn, deskExt, webphoneExt, deskName);
      steps.push(...applySteps);

      const reloadRes = await sshExec(conn, 'fwconsole reload 2>&1', 120000);
      steps.push({ step: 'reload', ok: reloadRes.code === 0, detail: reloadRes.code === 0 ? undefined : (reloadRes.stderr || reloadRes.stdout)?.slice(0, 300) });

      conn.end(); conn = null;

      await AccountSettings.mergeFreepbxSettings(accountId, {
        webphone_pair_enabled: true,
        webphone_paired_extension: deskExt,
        webphone_pair_prev_followme: JSON.stringify(captured),
        webphone_paired_at: new Date().toISOString(),
      });

      logger.info({ accountId, deskExt, webphoneExt }, 'Paired webphone with desk extension');
      res.json({ data: { success: true, deskExtension: deskExt, deskName, steps } });
    } catch (error) {
      try { conn?.end(); } catch { /* noop */ }
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  /**
   * POST /api/v1/integrations/freepbx/webphone/unpair
   * Undo pairing: restore the desk extension's Follow-Me and drop the CID alias.
   */
  static async unpair(req, res, next) {
    let conn;
    try {
      await requirePermission(req, 'webphone_settings.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const ssh = requireSshCreds(settings);
      if (!ssh.ok) return res.status(400).json({ success: false, error: ssh.error });

      const webphoneExt = String(settings.webphone_extension || '');
      const deskExt = settings.webphone_paired_extension ? String(settings.webphone_paired_extension) : null;

      if (!deskExt) {
        await AccountSettings.mergeFreepbxSettings(accountId, {
          webphone_pair_enabled: false,
          webphone_paired_extension: null,
          webphone_pair_prev_followme: null,
          webphone_paired_at: null,
        });
        return res.json({ data: { success: true, steps: [{ step: 'noop', ok: true, detail: 'no active pairing' }] } });
      }

      const prevFollowMe = safeParseJson(settings.webphone_pair_prev_followme);
      conn = await sshConnect(settings);
      const steps = await clearPairing(conn, webphoneExt, prevFollowMe, deskExt);
      const reloadRes = await sshExec(conn, 'fwconsole reload 2>&1', 120000);
      steps.push({ step: 'reload', ok: reloadRes.code === 0, detail: reloadRes.code === 0 ? undefined : (reloadRes.stderr || reloadRes.stdout)?.slice(0, 300) });
      conn.end(); conn = null;

      await AccountSettings.mergeFreepbxSettings(accountId, {
        webphone_pair_enabled: false,
        webphone_paired_extension: null,
        webphone_pair_prev_followme: null,
        webphone_paired_at: null,
      });

      logger.info({ accountId, deskExt, webphoneExt }, 'Unpaired webphone from desk extension');
      res.json({ data: { success: true, steps } });
    } catch (error) {
      try { conn?.end(); } catch { /* noop */ }
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  /**
   * GET /api/v1/integrations/freepbx/webphone/diagnose
   * Account-wide PBX readiness checks for the webphone (websocket modules, the /ws endpoint,
   * the public HTTPS binding, wss reachability + cert, and the RTP range). This is
   * extension-agnostic: per-extension provisioning/pairing is diagnosed on the extension.
   */
  static async diagnose(req, res, next) {
    try {
      await requirePermission(req, 'webphone_settings.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const ssh = requireSshCreds(settings);
      if (!ssh.ok) return res.status(400).json({ success: false, error: ssh.error });

      const { checks, host, wsPort, wsTls } = await diagnoseInfra(settings);

      res.json({
        data: {
          host,
          wsPort,
          wsTls,
          enabled: Boolean(settings.webphone_enabled),
          checks,
        },
      });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  /**
   * GET /api/v1/integrations/freepbx/webphone/credentials
   * Returns registration + signaling details for the browser dialer.
   */
  static async credentials(req, res, next) {
    try {
      await requirePermission(req, 'webphone_settings.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings.webphone_enabled) {
        return res.status(400).json({ success: false, error: 'Webphone is not enabled for this account.' });
      }
      const extension = settings.webphone_extension;
      const secret = settings.webphone_sip_secret;
      if (!extension || !secret) {
        return res.status(400).json({ success: false, error: 'Webphone is not provisioned yet. Provision it from Webphone settings.' });
      }

      const domain = settings.webphone_sip_domain || settings.webphone_ws_host || settings.ssh_host || settings.host || '';

      // Only accept a STUN/TURN override that is actually a valid ICE URL. Stored junk like
      // the literal string "null"/"undefined" (or a bare hostname) would otherwise be passed
      // straight into RTCPeerConnection and throw "'null' is not a valid URL" in the browser.
      const isValidIceUrl = (u) => typeof u === 'string' && /^(stuns?|turns?):\S+$/i.test(u.trim());
      const override = String(settings.webphone_stun_override || '').trim();
      let stunList = isValidIceUrl(override)
        ? [override]
        : (config.webphone.stunUrls || []).filter(isValidIceUrl);
      // Guarantee at least one usable STUN server so NAT traversal works out of the box.
      if (stunList.length === 0) stunList = ['stun:stun.l.google.com:19302'];
      const iceServers = stunList.map((urls) => ({ urls }));
      if (config.webphone.turnUrl && isValidIceUrl(config.webphone.turnUrl)) {
        iceServers.push({
          urls: config.webphone.turnUrl,
          username: config.webphone.turnUsername,
          credential: config.webphone.turnPassword,
        });
      }

      const proxyToken = signWebphoneToken({ accountId, extension });

      res.json({
        data: {
          wssUrl: config.webphone.signalingWssUrl || '',
          wsPath: config.webphone.wsPath,
          sipUri: `sip:${extension}@${domain}`,
          authUser: String(extension),
          password: secret,
          displayName: 'WiseCall Webphone',
          iceServers,
          proxyToken,
        },
      });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  /**
   * GET /api/v1/integrations/freepbx/webphone/me
   * Auth-only (no admin permission): does the CURRENT user have a webphone-enabled
   * extension? Used to gate the dashboard launch button.
   */
  static async me(req, res, next) {
    try {
      const accountId = req.user?.accountId || null;
      const userId = req.user?.id || null;
      if (!accountId || !userId) return res.json({ data: { enabled: false } });

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.webphone_enabled) return res.json({ data: { enabled: false } });

      const cfg = await Extension.findWebphoneEnabledByUser(userId, accountId);
      if (!cfg || !cfg.webrtcExt || !cfg.sipSecret) return res.json({ data: { enabled: false } });

      res.json({ data: { enabled: true, deskExtension: cfg.extNumber, name: cfg.name || null } });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/integrations/freepbx/webphone/my-credentials
   * Auth-only: registration + signaling details for the CURRENT user's own webphone,
   * resolved from their webphone-enabled extension (per-extension WebRTC ext + secret).
   */
  static async myCredentials(req, res, next) {
    try {
      const accountId = req.user?.accountId || null;
      const userId = req.user?.id || null;
      if (!accountId || !userId) {
        return res.status(401).json({ success: false, error: 'Not authenticated.' });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.webphone_enabled) {
        return res.status(400).json({ success: false, error: 'Webphone is not enabled for this account.' });
      }

      const cfg = await Extension.findWebphoneEnabledByUser(userId, accountId);
      if (!cfg || !cfg.webrtcExt || !cfg.sipSecret) {
        return res.status(404).json({ success: false, error: 'No webphone is enabled for your extension.' });
      }

      const extension = String(cfg.webrtcExt);
      const secret = cfg.sipSecret;
      const domain = settings.webphone_sip_domain || settings.webphone_ws_host || settings.ssh_host || settings.host || '';

      const isValidIceUrl = (u) => typeof u === 'string' && /^(stuns?|turns?):\S+$/i.test(u.trim());
      const override = String(settings.webphone_stun_override || '').trim();
      let stunList = isValidIceUrl(override)
        ? [override]
        : (config.webphone.stunUrls || []).filter(isValidIceUrl);
      if (stunList.length === 0) stunList = ['stun:stun.l.google.com:19302'];
      const iceServers = stunList.map((urls) => ({ urls }));
      if (config.webphone.turnUrl && isValidIceUrl(config.webphone.turnUrl)) {
        iceServers.push({
          urls: config.webphone.turnUrl,
          username: config.webphone.turnUsername,
          credential: config.webphone.turnPassword,
        });
      }

      const proxyToken = signWebphoneToken({ accountId, extension });

      res.json({
        data: {
          wssUrl: config.webphone.signalingWssUrl || '',
          wsPath: config.webphone.wsPath,
          sipUri: `sip:${extension}@${domain}`,
          authUser: extension,
          password: secret,
          displayName: cfg.name || `Extension ${cfg.extNumber}`,
          deskExtension: cfg.extNumber,
          iceServers,
          proxyToken,
        },
      });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
      next(error);
    }
  }

  /**
   * GET /api/v1/integrations/freepbx/webphone/directory
   * Auth-only: a lightweight extension -> name map for the current user's account, served
   * from WiseCall's own cached `extensions` table (no PBX round-trip). Used by the dialer to
   * show a called/calling party's name instead of a bare number. Hidden WebRTC (webphone)
   * extensions are excluded so they never surface as a dialable/nameable contact.
   */
  static async directory(req, res, next) {
    try {
      const accountId = req.user?.accountId || null;
      if (!accountId) return res.json({ data: { entries: [] } });

      const rows = await Extension.findByAccount(accountId);
      const entries = rows
        .filter((e) => e.type !== 'webrtc' && e.extNumber && e.name)
        .map((e) => ({ ext: String(e.extNumber), name: String(e.name) }));

      res.json({ data: { entries } });
    } catch (error) {
      next(error);
    }
  }
}
