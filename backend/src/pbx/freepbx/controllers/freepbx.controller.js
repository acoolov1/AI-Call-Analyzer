import crypto from 'crypto';
import { Client as SshClient } from 'ssh2';
import { FreePbxService } from '../services/freepbx.service.js';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { FreePbxCdrService } from '../services/freepbx-cdr.service.js';
import { FreepbxExtensionsService } from '../services/freepbx-extensions.service.js';
import { getFreePbxSyncStatus, runFreePbxSync } from '../jobs/freepbx-sync.job.js';
import { runFreePbxCdrSync } from '../jobs/freepbx-cdr-sync.job.js';
import { User } from '../../../core/models/User.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { ForbiddenError } from '../../../utils/errors.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';

const SSH_MYSQL_LOOPBACK_HOST = '127.0.0.1';
const SSH_MYSQL_HOST_ALIASES = ['127.0.0.1', 'localhost'];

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

function generateSafePassword(length = 32) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@#$%&*_-';
  const bytes = crypto.randomBytes(length);
  let result = '';
  for (let i = 0; i < length; i++) result += chars[bytes[i] % chars.length];
  return result;
}

function escapeMysqlString(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function escapeMysqlIdentifier(value, fallback) {
  const input = String(value ?? '').trim() || fallback;
  const normalized = input.replace(/[^A-Za-z0-9_$]/g, '');
  if (!normalized) {
    throw new Error(`Invalid MySQL identifier: ${input}`);
  }
  return `\`${normalized}\``;
}

function normalizeSshMysqlHost() {
  return SSH_MYSQL_LOOPBACK_HOST;
}

function getMysqlSshHostAliases(savedHost) {
  const aliases = new Set(SSH_MYSQL_HOST_ALIASES);
  const normalizedSavedHost = String(savedHost || '').trim().toLowerCase();
  if (normalizedSavedHost) {
    aliases.add(normalizedSavedHost);
  }
  return Array.from(aliases);
}

export class FreePbxController {
  /**
   * Helper to get target user ID (supports admin access)
   */
  static getTargetUserId(req) {
    const requestedUserId = req.query.userId;
    
    if (!requestedUserId) {
      return req.user.id;
    }
    
    if (!req.user.isAdmin) {
      throw new ForbiddenError('Only admins can access other users\' settings');
    }
    
    logger.info({ adminId: req.user.id, targetUserId: requestedUserId }, 'Admin accessing FreePBX settings');
    return requestedUserId;
  }

  static async _testGraphqlToken(settings) {
    try {
      const { FreepbxGraphqlService } = await import('../services/freepbx-graphql.service.js');
      const token = await FreepbxGraphqlService.getToken(settings, { scope: 'gql:core' });
      return Boolean(token);
    } catch {
      return false;
    }
  }


  static async status(req, res, next) {
    try {
      const userId = FreePbxController.getTargetUserId(req);
      const status = getFreePbxSyncStatus();
      const user = await User.findById(userId);
      res.json({
        success: true,
        data: {
          ...status,
          freepbxSettings: user.freepbxSettings,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async testConnection(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!FreePbxService.isEnabled(settings)) {
        return res.status(400).json({
          success: false,
          error: 'FreePBX integration is disabled. Please configure credentials first.',
        });
      }

      const result = await FreePbxService.testConnection(settings);
      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  static async sshStatus(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.json({ success: true, data: { ok: false, reason: 'no_credentials' } });
      }

      try {
        const conn = await sshConnect(settings);
        const { stdout } = await sshExec(conn, 'echo ok', 5000);
        conn.end();
        return res.json({ success: true, data: { ok: stdout.trim() === 'ok' } });
      } catch (err) {
        return res.json({ success: true, data: { ok: false, reason: err.message } });
      }
    } catch (error) {
      next(error);
    }
  }

  static async getPbxTimezone(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.json({ success: true, data: { timezone: null, reason: 'no_credentials' } });
      }

      let conn;
      try {
        conn = await sshConnect(settings);
      } catch (err) {
        return res.json({ success: true, data: { timezone: settings.pbx_timezone || null, reason: 'ssh_failed' } });
      }

      let detected = null;
      try {
        // Method 1: readlink /etc/localtime (most reliable on CentOS/RHEL)
        const { stdout } = await sshExec(conn, 'readlink -f /etc/localtime 2>/dev/null');
        if (stdout.includes('/zoneinfo/')) {
          detected = stdout.replace(/.*\/zoneinfo\//, '').trim();
        }
      } catch {}

      if (!detected) {
        try {
          // Method 2: timedatectl status
          const { stdout } = await sshExec(conn, 'timedatectl status 2>/dev/null');
          const match = stdout.match(/Time zone:\s*(\S+)/);
          if (match) detected = match[1];
        } catch {}
      }

      if (!detected) {
        try {
          // Method 3: FreePBX PHP config
          const { stdout } = await sshExec(conn, 'php -r "require(\\"/etc/freepbx.conf\\"); echo FreePBX::Config()->get(\\"PHPTIMEZONE\\");"');
          if (stdout && stdout.includes('/')) detected = stdout.trim();
        } catch {}
      }

      conn.end();

      if (detected && detected !== settings.pbx_timezone) {
        await AccountSettings.mergeFreepbxSettings(accountId, { pbx_timezone: detected });
      }

      res.json({ success: true, data: { timezone: detected || settings.pbx_timezone || null } });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Format a UTC offset (in minutes) and MariaDB `@@system_time_zone` abbreviation into a
   * human-readable label plus a parseable IANA/offset string.
   *   -240, "EDT" -> { display: "UTC-04:00 (EDT)", stored: "Etc/GMT+4" }
   *      0, "UTC" -> { display: "UTC",              stored: "UTC" }
   * `stored` uses POSIX Etc/GMT signs (inverted) and is only used as a fallback for calldate
   * interpretation; the primary conversion path uses MySQL's own clock (UNIX_TIMESTAMP).
   */
  static formatCdrClock(offsetMinutes, abbreviation) {
    const abbr = String(abbreviation || '').trim();
    const usableAbbr = /^[A-Za-z]{2,5}$/.test(abbr) && abbr.toUpperCase() !== 'UTC' ? abbr : null;

    if (!Number.isFinite(offsetMinutes) || offsetMinutes === 0) {
      return { display: 'UTC', stored: 'UTC' };
    }

    const sign = offsetMinutes < 0 ? '-' : '+';
    const abs = Math.abs(offsetMinutes);
    const hh = Math.floor(abs / 60);
    const mm = abs % 60;
    const pad = (n) => String(n).padStart(2, '0');
    const display = `UTC${sign}${pad(hh)}:${pad(mm)}${usableAbbr ? ` (${usableAbbr})` : ''}`;

    // Etc/GMT offsets support whole hours only and invert the sign (UTC-4 => Etc/GMT+4).
    const stored = mm === 0 ? `Etc/GMT${offsetMinutes < 0 ? '+' : '-'}${hh}` : 'UTC';
    return { display, stored };
  }

  /**
   * Detect the timezone the PBX's database writes CDR `calldate` values in, for display only.
   * The MySQL/MariaDB server clock is the true source of `calldate`, so we read that clock's offset
   * from UTC directly (TIMESTAMPDIFF) rather than the OS timezone — which is why this stays correct
   * even after the "Change" button moves the OS timezone. The actual time conversion in Call
   * History / Interactions no longer depends on this value (it uses MySQL's UNIX_TIMESTAMP per row);
   * this endpoint just tells the user which timezone WiseCall is converting CDR times from.
   */
  static async getCdrTimezone(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.json({ success: true, data: { timezone: null, reason: 'no_credentials' } });
      }

      let conn;
      try {
        conn = await sshConnect(settings);
      } catch (err) {
        return res.json({ success: true, data: { timezone: settings.cdr_timezone || null, reason: 'ssh_failed' } });
      }

      const rawDb = String(settings.mysql_database || 'asteriskcdrdb').replace(/[^A-Za-z0-9_]/g, '') || 'asteriskcdrdb';
      let offsetMinutes = null;
      let abbreviation = null;

      try {
        const { stdout } = await sshExec(
          conn,
          `mysql ${rawDb} -N -B -e "SELECT @@system_time_zone, TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(), NOW());" 2>/dev/null`
        );
        const parts = String(stdout || '').trim().split(/\t+/);
        if (parts.length >= 2) {
          abbreviation = parts[0].trim();
          const diff = parseInt(parts[1].trim(), 10);
          if (Number.isFinite(diff)) offsetMinutes = diff;
        }
      } catch {}

      conn.end();

      if (offsetMinutes == null) {
        return res.json({ success: true, data: { timezone: settings.cdr_timezone || null, reason: 'probe_failed' } });
      }

      const { display, stored } = FreePbxController.formatCdrClock(offsetMinutes, abbreviation);

      if (stored && stored !== settings.cdr_timezone) {
        await AccountSettings.mergeFreepbxSettings(accountId, { cdr_timezone: stored });
      }

      res.json({
        success: true,
        data: { timezone: display, storedTimezone: stored, offsetMinutes, abbreviation, source: 'mysql_clock' },
      });
    } catch (error) {
      next(error);
    }
  }

  static async setPbxTimezone(req, res, next) {
    try {
      await requirePermission(req, 'freepbx_integration.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const { timezone } = req.body;
      if (!timezone || typeof timezone !== 'string' || (!timezone.includes('/') && timezone !== 'UTC')) {
        return res.status(400).json({ success: false, error: 'Valid IANA timezone required (e.g. America/New_York).' });
      }

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH connection required to change PBX timezone.' });
      }

      const conn = await sshConnect(settings);

      // Validate the timezone exists on the PBX
      const { stdout: tzList } = await sshExec(conn, 'timedatectl list-timezones 2>/dev/null');
      const available = tzList.split('\n').map((t) => t.trim());
      if (!available.includes(timezone)) {
        conn.end();
        return res.status(400).json({ success: false, error: `Timezone "${timezone}" is not available on this PBX.` });
      }

      // 1. Set system timezone via timedatectl
      const { code: sysCode, stderr: sysErr } = await sshExec(conn, `timedatectl set-timezone ${timezone}`);
      if (sysCode !== 0) {
        conn.end();
        return res.status(500).json({ success: false, error: `Failed to set system timezone: ${sysErr}` });
      }

      // 2. Update /etc/sysconfig/clock (FreePBX System Admin reads this)
      try {
        await sshExec(conn, `echo "ZONE=${timezone}" > /etc/sysconfig/clock`);
      } catch {}

      // 3. Set FreePBX PHPTIMEZONE config
      try {
        await sshExec(conn, `fwconsole setting PHPTIMEZONE ${timezone} 2>/dev/null`);
      } catch {}

      conn.end();

      await AccountSettings.mergeFreepbxSettings(accountId, { pbx_timezone: timezone });

      logger.info({ accountId, timezone }, 'PBX timezone updated');
      res.json({ success: true, data: { timezone } });
    } catch (error) {
      next(error);
    }
  }

  static async testSshConnection(req, res, next) {
    try {
      const userId = FreePbxController.getTargetUserId(req);
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to test SSH connection.',
        });
      }

      // One SSH connection: validate base path and confirm extension fetch succeeds.
      const result = await FreepbxExtensionsService.testAndFetchExtensions(settings);
      res.json({
        success: true,
        data: {
          ok: true,
          pathExists: result.pathExists,
          basePath: result.basePath,
          extensionsUpdated: (result.extensions || []).length,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async recordingsStats(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({
          success: false,
          error: 'SSH host, username, and password or private key are required to get recordings folder stats.',
        });
      }

      const result = await FreePbxSshService.getFolderStats(settings);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async syncNow(req, res, next) {
    try {
      const userId = FreePbxController.getTargetUserId(req);
      const result = await runFreePbxSync({ reason: 'manual', userId });
      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  static async setupGraphql(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.edit');

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials must be saved and tested before setting up GraphQL.' });
      }

      const DEFAULT_API_SCOPES = 'gql rest';
      const appName = (req.body?.name || 'WiseCall').replace(/'/g, "\\'");
      const appScopes = (req.body?.scopes || DEFAULT_API_SCOPES).replace(/'/g, "\\'");
      const useTls = req.body?.tls !== undefined ? Boolean(req.body.tls) : true;
      const customPort = req.body?.port ? Number(req.body.port) : null;

      const conn = await sshConnect(settings);
      try {
        const phpCmd = `php -r 'require "/etc/freepbx.conf"; $r = FreePBX::Api()->applications->add("","client_credentials","${appName}","${appName} API","","","${appScopes}"); echo json_encode($r);'`;
        const { stdout, stderr, code } = await sshExec(conn, phpCmd, 30000);

        if (code !== 0) {
          logger.error({ stdout, stderr, code }, 'GraphQL setup PHP command failed');
          return res.status(500).json({ success: false, error: `PHP command failed (exit ${code}): ${stderr || stdout}` });
        }

        let parsed;
        try {
          parsed = JSON.parse(stdout);
        } catch {
          logger.error({ stdout }, 'GraphQL setup returned non-JSON');
          return res.status(500).json({ success: false, error: `Unexpected response from FreePBX: ${stdout.substring(0, 300)}` });
        }

        const clientId = parsed.client_id || parsed.clientId;
        const clientSecret = parsed.client_secret || parsed.clientSecret;
        if (!clientId || !clientSecret) {
          logger.error({ parsed }, 'GraphQL setup missing client_id or client_secret');
          return res.status(500).json({ success: false, error: 'FreePBX did not return client_id/client_secret.' });
        }

        const graphqlHost = settings.ssh_host;
        const graphqlPort = customPort || (useTls ? 443 : 80);
        await AccountSettings.mergeFreepbxSettings(accountId, {
          graphql_client_id: clientId,
          graphql_client_secret: clientSecret,
          graphql_host: graphqlHost,
          graphql_port: graphqlPort,
          graphql_tls: useTls,
        });

        logger.info({ accountId, clientId, useTls }, 'GraphQL API application created on FreePBX');
        res.json({ success: true, data: { client_id: clientId, status: 'created' } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async setupMysqlCdr(req, res, next) {
    try {
      const userId = FreePbxController.getTargetUserId(req);
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.edit');

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials must be saved and tested before setting up MySQL CDR.' });
      }

      const password = generateSafePassword(32);
      const mysqlUserRaw = String(req.body?.username || 'wisecall').trim() || 'wisecall';
      const mysqlUser = escapeMysqlString(mysqlUserRaw);
      const dbNameRaw = String(req.body?.database || 'asteriskcdrdb').trim() || 'asteriskcdrdb';
      const dbName = escapeMysqlIdentifier(dbNameRaw, 'asteriskcdrdb');
      const mysqlHost = normalizeSshMysqlHost();

      const conn = await sshConnect(settings);
      try {
        const grantSql = [
          `GRANT SELECT ON ${dbName}.* TO '${mysqlUser}'@'127.0.0.1' IDENTIFIED BY '${password}';`,
          `GRANT SELECT ON ${dbName}.* TO '${mysqlUser}'@'localhost' IDENTIFIED BY '${password}';`,
          `FLUSH PRIVILEGES;`,
        ].join('\n');
        const grantCmd = `mysql -u root <<'EOSQL'\n${grantSql}\nEOSQL`;
        const { stdout: grantOut, stderr: grantErr, code: grantCode } = await sshExec(conn, grantCmd, 15000);

        if (grantCode !== 0) {
          logger.error({ grantOut, grantErr, grantCode }, 'MySQL CDR user grant failed');
          return res.status(500).json({ success: false, error: `MySQL GRANT failed (exit ${grantCode}): ${grantErr || grantOut}` });
        }

        await AccountSettings.mergeFreepbxSettings(accountId, {
          mysql_host: mysqlHost,
          mysql_port: 3306,
          mysql_username: mysqlUserRaw,
          mysql_password: password,
          mysql_database: dbNameRaw,
        });

        let testOk = false;
        let liveAccessMode = null;
        try {
          const updatedSettings = await AccountSettings.getFreepbxSettings(accountId);
          const result = await FreePbxCdrService.testLiveAccess(updatedSettings);
          testOk = true;
          liveAccessMode = result.mode;
        } catch {
          testOk = false;
        }

        if (testOk) {
          const current = await AccountSettings.getFreepbxSettings(accountId);
          const merge = {};
          if (!current.enabled) merge.enabled = true;
          if (!current.calls_sync_enabled) merge.calls_sync_enabled = true;
          if (!current.integration_date) merge.integration_date = new Date().toISOString();
          if (Object.keys(merge).length) await AccountSettings.mergeFreepbxSettings(accountId, merge);
          runFreePbxCdrSync({ reason: 'mysql-setup', userId }).catch((err) => {
            logger.error({ error: err.message, userId }, 'Auto-sync after MySQL setup failed');
          });
        }

        logger.info({ userId, mysqlHost, testOk, liveAccessMode }, 'MySQL CDR user created on FreePBX for SSH-backed access');
        res.json({
          success: true,
          data: {
            status: 'created',
            mysql_host: mysqlHost,
            mysql_username: mysqlUserRaw,
            test_ok: testOk,
            live_access_mode: liveAccessMode,
          },
        });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async listGraphqlApps(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.view');

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const { stdout, code } = await sshExec(conn, `mysql -u root asterisk -B -N -e "SELECT client_id, client_secret, name, description, grant_type, allowed_scopes FROM api_applications"`, 15000);
        if (code !== 0) {
          return res.status(500).json({ success: false, error: 'Failed to query api_applications table.' });
        }
        const apps = stdout
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const [client_id, client_secret, name, description, grant_type, allowed_scopes] = line.split('\t');
            return { client_id, client_secret, name, description, grant_type, allowed_scopes };
          });
        let activeConnectionOk = null;
        if (settings.graphql_client_id && settings.graphql_client_secret && (settings.graphql_host || settings.ssh_host)) {
          activeConnectionOk = await FreePbxController._testGraphqlToken(settings);
        }

        res.json({ success: true, data: { apps, active_connection_ok: activeConnectionOk } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async listMysqlUsers(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.view');

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const { stdout, code } = await sshExec(conn, `mysql -u root mysql -B -N -e "SELECT User, Host FROM user WHERE User NOT IN ('root','','mysql.sys','mysql.session','mariadb.sys','debian-sys-maint')"`, 15000);
        if (code !== 0) {
          return res.status(500).json({ success: false, error: 'Failed to query mysql.user table.' });
        }
        const users = stdout
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const [user, host] = line.split('\t');
            return { user, host };
          });
        let activeConnectionOk = null;
        let liveAccessMode = FreePbxCdrService.getLiveMysqlAccessMode(settings);
        if (FreePbxCdrService.hasSshMysqlAccess(settings)) {
          try {
            const result = await FreePbxCdrService.testLiveAccess(settings);
            activeConnectionOk = true;
            liveAccessMode = result.mode;
          } catch {
            activeConnectionOk = false;
          }
        }

        res.json({
          success: true,
          data: {
            users,
            active_connection_ok: activeConnectionOk,
            live_access_mode: liveAccessMode,
            active_mysql_user: settings.mysql_username || null,
            active_mysql_host: settings.mysql_host || null,
            active_mysql_host_aliases: getMysqlSshHostAliases(settings.mysql_host),
          },
        });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async deleteGraphqlApp(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.edit');

      const { client_id } = req.body;
      if (!client_id) {
        return res.status(400).json({ success: false, error: 'client_id is required.' });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const escaped = client_id.replace(/'/g, "\\'");
        const { code, stderr } = await sshExec(conn, `mysql -u root asterisk -e "DELETE FROM api_applications WHERE client_id = '${escaped}'"`, 15000);
        if (code !== 0) {
          logger.error({ stderr, code }, 'Failed to delete GraphQL app');
          return res.status(500).json({ success: false, error: `MySQL DELETE failed: ${stderr}` });
        }

        if (settings.graphql_client_id === client_id) {
          await AccountSettings.mergeFreepbxSettings(accountId, {
            graphql_client_id: '',
            graphql_client_secret: '',
          });
        }

        logger.info({ accountId, client_id }, 'GraphQL app deleted from FreePBX');
        res.json({ success: true });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async connectGraphqlApp(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.edit');

      const { client_id } = req.body;
      if (!client_id) {
        return res.status(400).json({ success: false, error: 'client_id is required.' });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const graphqlHost = settings.ssh_host;
      const useTls = req.body?.tls !== undefined ? Boolean(req.body.tls) : (settings.graphql_tls ?? true);
      const customPort = req.body?.port ? Number(req.body.port) : null;
      const graphqlPort = customPort || (useTls ? 443 : 80);
      const isSameApp = settings.graphql_client_id === client_id;

      if (isSameApp) {
        await AccountSettings.mergeFreepbxSettings(accountId, {
          graphql_host: graphqlHost,
          graphql_port: graphqlPort,
          graphql_tls: useTls,
        });
        logger.info({ accountId, client_id }, 'Updated GraphQL connection settings');
        return res.json({ success: true, data: { client_id, status: 'connected' } });
      }

      const conn = await sshConnect(settings);
      try {
        const escaped = client_id.replace(/'/g, "\\'");
        const { stdout, code } = await sshExec(conn, `mysql -u root asterisk -B -N -e "SELECT client_secret FROM api_applications WHERE client_id = '${escaped}'"`, 15000);
        if (code !== 0 || !stdout.trim()) {
          return res.status(404).json({ success: false, error: 'App not found or unable to read secret.' });
        }

        const clientSecret = stdout.trim();

        await AccountSettings.mergeFreepbxSettings(accountId, {
          graphql_client_id: client_id,
          graphql_client_secret: clientSecret,
          graphql_host: graphqlHost,
          graphql_port: graphqlPort,
          graphql_tls: useTls,
        });

        logger.info({ accountId, client_id }, 'Connected to GraphQL app');
        res.json({ success: true, data: { client_id, status: 'connected' } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async deleteMysqlUser(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.edit');

      const { user, host } = req.body;
      if (!user || !host) {
        return res.status(400).json({ success: false, error: 'user and host are required.' });
      }

      const PROTECTED_USERS = ['root', 'freepbxuser', 'asteriskuser', 'mysql.sys', 'mysql.session', 'mariadb.sys', 'debian-sys-maint'];
      if (PROTECTED_USERS.includes(user)) {
        return res.status(403).json({ success: false, error: `Cannot delete protected system user "${user}".` });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const escapedUser = user.replace(/'/g, "\\'");
        const escapedHost = host.replace(/'/g, "\\'");
        const { code, stderr } = await sshExec(conn, `mysql -u root -e "DROP USER '${escapedUser}'@'${escapedHost}'; FLUSH PRIVILEGES;"`, 15000);
        if (code !== 0) {
          logger.error({ stderr, code }, 'Failed to delete MySQL user');
          return res.status(500).json({ success: false, error: `DROP USER failed: ${stderr}` });
        }

        if (settings.mysql_username === user) {
          await AccountSettings.mergeFreepbxSettings(accountId, {
            mysql_username: '',
            mysql_password: '',
            mysql_host: '',
          });
        }

        logger.info({ accountId, user, host }, 'MySQL user deleted from FreePBX');
        res.json({ success: true });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async connectMysqlUser(req, res, next) {
    try {
      const userId = FreePbxController.getTargetUserId(req);
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.edit');

      const { user, password, port, database } = req.body;
      if (!user || !password) {
        return res.status(400).json({ success: false, error: 'user and password are required.' });
      }

      const PROTECTED_USERS = ['root', 'freepbxuser', 'asteriskuser', 'mysql.sys', 'mysql.session', 'mariadb.sys', 'debian-sys-maint'];
      if (PROTECTED_USERS.includes(user)) {
        return res.status(403).json({ success: false, error: `Cannot connect using protected system user "${user}".` });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host) {
        return res.status(400).json({ success: false, error: 'SSH host required.' });
      }

      const mysqlHost = normalizeSshMysqlHost();

      await AccountSettings.mergeFreepbxSettings(accountId, {
        mysql_host: mysqlHost,
        mysql_port: port || 3306,
        mysql_username: user,
        mysql_password: password,
        mysql_database: database || 'asteriskcdrdb',
      });

      const current = await AccountSettings.getFreepbxSettings(accountId);
      const merge = {};
      if (!current.enabled) merge.enabled = true;
      if (!current.calls_sync_enabled) merge.calls_sync_enabled = true;
      if (!current.integration_date) merge.integration_date = new Date().toISOString();
      if (Object.keys(merge).length) await AccountSettings.mergeFreepbxSettings(accountId, merge);
      runFreePbxCdrSync({ reason: 'mysql-connect', userId }).catch((err) => {
        logger.error({ error: err.message, userId }, 'Auto-sync after MySQL connect failed');
      });

      let liveAccessMode = null;
      try {
        const updatedSettings = await AccountSettings.getFreepbxSettings(accountId);
        const result = await FreePbxCdrService.testLiveAccess(updatedSettings);
        liveAccessMode = result.mode;
      } catch {}

      logger.info({ userId, user, mysqlHost, liveAccessMode }, 'Connected to MySQL user for SSH-backed access');
      res.json({ success: true, data: { user, host: mysqlHost, status: 'connected', live_access_mode: liveAccessMode } });
    } catch (error) {
      next(error);
    }
  }

  static async listCertificates(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.view');

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const phpCmd = `php -r '
          require "/etc/freepbx.conf";
          $cm = FreePBX::Certman();
          $allCerts = $cm->getAllManagedCertificates();
          $result = [];
          foreach ($allCerts as $c) {
            $details = $cm->getCertificateDetails($c["cid"]);
            $crtInfo = isset($details["info"]["crt"]) ? $details["info"]["crt"] : [];
            $issuer = isset($crtInfo["issuer"]) ? $crtInfo["issuer"] : [];
            $result[] = [
              "cid" => $c["cid"],
              "basename" => $c["basename"],
              "description" => $c["description"],
              "type" => $c["type"],
              "isDefault" => !empty($c["default"]) && $c["default"] != "0",
              "issuer" => isset($issuer["CN"]) ? $issuer["CN"] : (isset($issuer["O"]) ? $issuer["O"] : ""),
              "validFrom" => isset($crtInfo["validFrom"]) ? $crtInfo["validFrom"] : "",
              "validTo" => isset($crtInfo["validTo"]) ? $crtInfo["validTo"] : "",
            ];
          }
          echo json_encode($result);
        '`;
        const { stdout } = await sshExec(conn, phpCmd, 20000);

        let rawCerts;
        try { rawCerts = JSON.parse(stdout.trim()); } catch { rawCerts = []; }

        const certs = rawCerts.map(c => ({
          ...c,
          typeLabel: c.type === 'le' ? 'Let\'s Encrypt' : 'Self-Signed',
        }));

        res.json({ success: true, data: { certs } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async listPbxPorts(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.view');

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const { stdout: httpOut } = await sshExec(conn, `grep "^Listen" /etc/httpd/conf.d/schmoozecom.conf 2>/dev/null | head -1 | awk '{print $2}'`, 10000);
        const { stdout: httpsOut } = await sshExec(conn, `grep "^Listen" /etc/httpd/conf.d/ssl.conf 2>/dev/null | awk '{print $2}'`, 10000);

        const httpPort = parseInt(httpOut.trim(), 10) || null;
        const httpsPort = parseInt(httpsOut.trim(), 10) || null;

        res.json({ success: true, data: { http_port: httpPort, https_port: httpsPort } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async generateCertificate(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.edit');

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const certName = (req.body?.name || settings.ssh_host).replace(/'/g, "\\'");
      if (!certName) {
        return res.status(400).json({ success: false, error: 'Certificate name is required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const phpCmd = `php -r '
          require "/etc/freepbx.conf";
          $cm = FreePBX::Certman();
          $cas = $cm->getAllManagedCAs();
          $caid = null;
          if (is_array($cas)) { foreach($cas as $ca) { $caid = $ca["uid"]; break; } }
          if (!$caid) { echo json_encode(["error" => "No Certificate Authority found"]); exit; }
          try {
            $cid = $cm->generateCertificate($caid, "${certName}", "${certName}");
            echo json_encode(["success" => true, "cid" => $cid]);
          } catch (Exception $e) {
            echo json_encode(["error" => $e->getMessage()]);
          }
        '`;
        const { stdout, code } = await sshExec(conn, phpCmd, 30000);

        let parsed;
        try { parsed = JSON.parse(stdout.trim()); } catch {
          return res.status(500).json({ success: false, error: `Unexpected response: ${stdout.substring(0, 300)}` });
        }

        if (parsed.error) {
          return res.status(400).json({ success: false, error: parsed.error });
        }

        await sshExec(conn, 'fwconsole reload --quiet 2>/dev/null', 30000);

        logger.info({ accountId, certName, cid: parsed.cid }, 'Generated self-signed certificate');
        res.json({ success: true, data: { cid: parsed.cid, name: certName } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async deleteCertificate(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.edit');

      const { cid } = req.body;
      if (!cid) {
        return res.status(400).json({ success: false, error: 'Certificate ID (cid) is required.' });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const escapedCid = String(cid).replace(/'/g, "\\'");
        const phpCmd = `php -r '
          require "/etc/freepbx.conf";
          $cm = FreePBX::Certman();
          $allCerts = $cm->getAllManagedCertificates();
          $found = false;
          foreach ($allCerts as $c) {
            if ($c["cid"] == "${escapedCid}") {
              $found = true;
              if (!empty($c["default"]) && $c["default"] != "0") {
                echo json_encode(["error" => "Cannot delete the default certificate. Set another certificate as default first."]);
                exit;
              }
              break;
            }
          }
          if (!$found) { echo json_encode(["error" => "Certificate not found."]); exit; }
          try {
            $cm->removeCertificate("${escapedCid}");
            echo json_encode(["success" => true]);
          } catch (Exception $e) {
            echo json_encode(["error" => $e->getMessage()]);
          }
        '`;
        const { stdout } = await sshExec(conn, phpCmd, 15000);

        let parsed;
        try { parsed = JSON.parse(stdout.trim()); } catch {
          return res.status(500).json({ success: false, error: `Unexpected response: ${stdout.substring(0, 300)}` });
        }
        if (parsed.error) {
          return res.status(400).json({ success: false, error: parsed.error });
        }

        logger.info({ accountId, cid }, 'Deleted certificate');
        res.json({ success: true, data: { cid } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async setDefaultCertificate(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      await requirePermission(req, 'freepbx_integration.edit');

      const { cid } = req.body;
      if (!cid) {
        return res.status(400).json({ success: false, error: 'Certificate ID (cid) is required.' });
      }

      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username || (!settings?.ssh_password && !settings?.ssh_private_key)) {
        return res.status(400).json({ success: false, error: 'SSH credentials required.' });
      }

      const conn = await sshConnect(settings);
      try {
        const escapedCid = String(cid).replace(/'/g, "\\'");
        const phpCmd = `php -r '
          require "/etc/freepbx.conf";
          $cm = FreePBX::Certman();
          try {
            $cm->makeCertDefault("${escapedCid}");
            echo json_encode(["success" => true]);
          } catch (Exception $e) {
            echo json_encode(["error" => $e->getMessage()]);
          }
        '`;
        const { stdout } = await sshExec(conn, phpCmd, 15000);

        let parsed;
        try { parsed = JSON.parse(stdout.trim()); } catch {
          return res.status(500).json({ success: false, error: `Unexpected response: ${stdout.substring(0, 300)}` });
        }
        if (parsed.error) {
          return res.status(400).json({ success: false, error: parsed.error });
        }

        await sshExec(conn, 'fwconsole reload --quiet 2>/dev/null', 30000);

        logger.info({ accountId, cid }, 'Set default certificate');
        res.json({ success: true, data: { cid } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }
}

