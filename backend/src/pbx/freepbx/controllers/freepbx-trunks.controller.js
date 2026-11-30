import { Client as SshClient } from 'ssh2';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { FreepbxGraphqlService } from '../services/freepbx-graphql.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';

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

function parseRegistrations(stdout) {
  const map = {};
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('=') || trimmed.includes('Registration')) continue;
    // Format: "  <ServerURI>   <ClientURI>  <Status>"
    const parts = trimmed.split(/\s{2,}/);
    if (parts.length < 3) continue;
    const serverUri = parts[0].trim();
    const status = parts[parts.length - 1].trim();
    // ServerURI typically contains the trunk name as the sorcery_id
    const name = serverUri.replace(/^sip:/, '').split('@')[0];
    if (name) map[name] = status;
  }
  return map;
}

export class FreepbxTrunksController {
  static async list(req, res, next) {
    try {
      await requirePermission(req, 'trunks.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const [listResult, regResult] = await Promise.all([
          sshExec(conn, 'fwconsole trunk --list --json', 15000),
          sshExec(conn, 'asterisk -rx "pjsip show registrations" 2>&1', 15000),
        ]);

        let rawTrunks = [];
        try {
          rawTrunks = JSON.parse(listResult.stdout);
        } catch {
          logger.warn({ stdout: listResult.stdout }, 'Failed to parse fwconsole trunk JSON');
        }

        const regMap = parseRegistrations(regResult.stdout);

        const trunks = rawTrunks.map((t) => ({
          trunkId: String(t.trunkid),
          tech: t.tech || 'unknown',
          channelId: t.channelid || '',
          disabled: t.disabled === 'on',
          registration: regMap[t.channelid] || 'N/A',
        }));

        res.json({ data: { trunks } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async enable(req, res, next) {
    try {
      await requirePermission(req, 'trunks.edit');
      const accountId = await resolveTargetAccountId(req);
      const { trunkId } = req.params;
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const result = await sshExec(conn, `fwconsole trunk --enable ${trunkId}`, 15000);
        if (result.code !== 0) {
          throw new Error(result.stderr || result.stdout || 'Failed to enable trunk');
        }
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ trunkId, error: reloadErr.message }, 'Trunk enabled but config reload failed');
      }

      res.json({ data: { success: true, trunkId, action: 'enabled' } });
    } catch (error) {
      next(error);
    }
  }

  static async disable(req, res, next) {
    try {
      await requirePermission(req, 'trunks.edit');
      const accountId = await resolveTargetAccountId(req);
      const { trunkId } = req.params;
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const result = await sshExec(conn, `fwconsole trunk --disable ${trunkId}`, 15000);
        if (result.code !== 0) {
          throw new Error(result.stderr || result.stdout || 'Failed to disable trunk');
        }
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ trunkId, error: reloadErr.message }, 'Trunk disabled but config reload failed');
      }

      res.json({ data: { success: true, trunkId, action: 'disabled' } });
    } catch (error) {
      next(error);
    }
  }
}
