import mysql from 'mysql2/promise';
import { logger } from '../../../utils/logger.js';
import { FreePbxSshService } from './freepbx-ssh.service.js';

export class FreePbxCdrService {
  static formatDateInTimeZone(date, timeZone = 'UTC') {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    const parts = formatter.formatToParts(date);
    const year = parts.find((part) => part.type === 'year')?.value || '1970';
    const month = parts.find((part) => part.type === 'month')?.value || '01';
    const day = parts.find((part) => part.type === 'day')?.value || '01';
    return `${year}-${month}-${day}`;
  }


  /**
   * Convert a local datetime string (e.g. "2026-03-13 11:29:00") in a given
   * IANA timezone to a UTC ISO string, correctly handling DST.
   */
  static localDatetimeToUtc(dateStr, timezone = 'America/New_York') {
    const m = dateStr.match(/(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
    if (!m) return new Date(dateStr).toISOString();

    const [, yr, mo, dy, hr, mn, sc] = m.map(Number);
    const guessUtc = Date.UTC(yr, mo - 1, dy, hr, mn, sc);

    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    });
    const localStr = fmt.format(new Date(guessUtc));
    const lp = localStr.match(/(\d{4})-(\d{2})-(\d{2}),?\s+(\d{2}):(\d{2}):(\d{2})/);
    if (!lp) return new Date(guessUtc).toISOString();

    const h = +lp[4] === 24 ? 0 : +lp[4];
    const localAtGuess = Date.UTC(+lp[1], +lp[2] - 1, +lp[3], h, +lp[5], +lp[6]);
    const offsetMs = localAtGuess - guessUtc;
    return new Date(guessUtc - offsetMs).toISOString();
  }

  /**
   * Convert a UTC ISO string to a local datetime string ("YYYY-MM-DD HH:MM:SS")
   * in the given IANA timezone, correctly handling DST.
   */
  static utcToLocalDatetime(isoStr, timezone = 'America/New_York') {
    const d = new Date(isoStr);
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(d);
    const year = parts.find((part) => part.type === 'year')?.value || '1970';
    const month = parts.find((part) => part.type === 'month')?.value || '01';
    const day = parts.find((part) => part.type === 'day')?.value || '01';
    const rawHour = parts.find((part) => part.type === 'hour')?.value || '00';
    const hour = rawHour === '24' ? '00' : rawHour;
    const minute = parts.find((part) => part.type === 'minute')?.value || '00';
    const second = parts.find((part) => part.type === 'second')?.value || '00';
    return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
  }

  static isEnabled(settings) {
    if (!settings?.enabled) return false;
    if (!settings?.calls_sync_enabled) return false;
    if (!settings?.mysql_host || !settings?.mysql_username || !settings?.mysql_password) return false;
    return true;
  }

  static hasMysqlTunnelConfig(settings) {
    const hasMysqlCreds = Boolean(settings?.mysql_username) && Boolean(settings?.mysql_password);
    const hasSshCreds = Boolean(settings?.ssh_host) && Boolean(settings?.ssh_username)
      && (Boolean(settings?.ssh_password) || Boolean(settings?.ssh_private_key));
    return hasMysqlCreds && hasSshCreds;
  }

  static getLiveMysqlAccessMode(settings) {
    const hasSshCreds = Boolean(settings?.ssh_host) && Boolean(settings?.ssh_username)
      && (Boolean(settings?.ssh_password) || Boolean(settings?.ssh_private_key));
    if (!hasSshCreds) {
      return 'none';
    }

    if (String(settings?.ssh_username || '').trim() === 'root') {
      return 'ssh_root';
    }

    if (Boolean(settings?.mysql_username) && Boolean(settings?.mysql_password)) {
      return 'ssh_mysql';
    }

    return 'none';
  }

  static hasSshMysqlAccess(settings) {
    return this.getLiveMysqlAccessMode(settings) !== 'none';
  }

  static validateTimeZone(timeZone) {
    try {
      Intl.DateTimeFormat('en-US', { timeZone: timeZone || 'UTC' });
      return true;
    } catch {
      return false;
    }
  }

  static parseCnam(clid) {
    if (!clid) return '';
    const match = String(clid).match(/"(.+?)"/);
    return match ? match[1] : '';
  }

  static sqlQuote(value) {
    return `'${String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  }

  static localDateBoundaryToUtc(localDate, timeZone, endOfDay = false) {
    return this.localDatetimeToUtc(
      `${localDate} ${endOfDay ? '23:59:59' : '00:00:00'}`,
      timeZone || 'UTC'
    );
  }

  /**
   * The timezone CDR `calldate` values are actually written in. Prefer the auto-detected
   * cdr_timezone (probed from the PBX's MySQL clock / Asterisk usegmtime); otherwise default to
   * UTC. We deliberately do NOT fall back to pbx_timezone (the OS clock) because the CDR storage
   * timezone is decoupled from the system timezone — trusting the OS clock is what caused calldate
   * to be misread. UTC is the correct, safe default for our cloud FreePBX fleet; the detector
   * overrides it whenever a box actually stores calldate in a non-UTC zone.
   */
  static resolveCdrTimezone(freepbxSettings) {
    return String(freepbxSettings?.cdr_timezone || 'UTC').trim() || 'UTC';
  }

  static deriveOccurredAt(row, pbxTimezone) {
    const calldate = String(row?.calldate || '').trim();
    if (!calldate) return null;

    try {
      return this.localDatetimeToUtc(calldate, pbxTimezone || 'UTC');
    } catch {
      return null;
    }
  }

  static normalizeMysqlSettings(freepbxSettings) {
    return {
      host: freepbxSettings?.mysql_host || freepbxSettings?.host,
      port: freepbxSettings?.mysql_port || 3306,
      user: freepbxSettings?.mysql_username,
      password: freepbxSettings?.mysql_password,
      database: freepbxSettings?.mysql_database || 'asteriskcdrdb',
      dateStrings: true, // Return DATE/DATETIME as strings, not Date objects
    };
  }

  static resolveTunnelTargetHost(freepbxSettings, mysqlConfig) {
    const mysqlHost = String(mysqlConfig.host || '').trim();
    const sshHost = String(freepbxSettings?.ssh_host || '').trim();
    if (!mysqlHost) {
      return '127.0.0.1';
    }
    if (mysqlHost === 'localhost' || mysqlHost === '127.0.0.1') {
      return '127.0.0.1';
    }
    if (sshHost && mysqlHost === sshHost) {
      return '127.0.0.1';
    }
    return mysqlHost;
  }

  static async openMysqlTunnel(freepbxSettings, mysqlConfig) {
    const sshConn = await FreePbxSshService.connect(freepbxSettings);
    const targetHost = this.resolveTunnelTargetHost(freepbxSettings, mysqlConfig);
    const targetPort = Number(mysqlConfig.port) || 3306;

    try {
      const stream = await new Promise((resolve, reject) => {
        sshConn.forwardOut(
          '127.0.0.1',
          0,
          targetHost,
          targetPort,
          (error, forwardedStream) => {
            if (error) {
              reject(error);
              return;
            }
            resolve(forwardedStream);
          }
        );
      });

      return { sshConn, stream, targetHost, targetPort };
    } catch (error) {
      try {
        sshConn.end();
      } catch {}
      throw error;
    }
  }

  static async createConnection(freepbxSettings) {
    if (!this.hasMysqlTunnelConfig(freepbxSettings)) {
      throw new Error('FreePBX MySQL over SSH requires saved SSH credentials and MySQL credentials');
    }

    const mysqlConfig = this.normalizeMysqlSettings(freepbxSettings);
    
    try {
      const { sshConn, stream, targetHost, targetPort } = await this.openMysqlTunnel(freepbxSettings, mysqlConfig);
      const connection = await mysql.createConnection({
        user: mysqlConfig.user,
        password: mysqlConfig.password,
        database: mysqlConfig.database,
        dateStrings: mysqlConfig.dateStrings,
        connectTimeout: 15000,
        stream,
      });

      const originalEnd = connection.end.bind(connection);
      connection.end = async (...args) => {
        try {
          return await originalEnd(...args);
        } finally {
          try {
            sshConn.end();
          } catch {}
        }
      };

      connection.on('error', () => {
        try {
          sshConn.end();
        } catch {}
      });

      return connection;
    } catch (error) {
      logger.error(
        {
          error: error.message,
          mysqlHost: mysqlConfig.host,
          sshHost: freepbxSettings?.ssh_host || null,
          mysqlPort: mysqlConfig.port,
        },
        'Failed to connect to MySQL over SSH tunnel'
      );
      throw new Error(`Failed to connect to MySQL over SSH tunnel: ${error.message}`);
    }
  }

  static async testConnection(freepbxSettings) {
    let connection;
    try {
      connection = await this.createConnection(freepbxSettings);
      const [rows] = await connection.execute('SELECT COUNT(*) as count FROM cdr LIMIT 1');
      return {
        ok: true,
        recordCount: rows[0]?.count || 0,
      };
    } catch (error) {
      logger.error({ error: error.message }, 'MySQL connection test failed');
      throw new Error(`Failed to test MySQL connection: ${error.message}`);
    } finally {
      if (connection) {
        await connection.end();
      }
    }
  }

  static async testLiveAccess(freepbxSettings) {
    const mode = this.getLiveMysqlAccessMode(freepbxSettings);
    if (mode === 'none') {
      throw new Error('FreePBX SSH and MySQL credentials are required for live PBX call history.');
    }

    try {
      return await FreePbxSshService.withConnection(freepbxSettings, async (conn) => {
        const output = await this.runMysqlQueryOverSsh({
          conn,
          sql: 'SELECT 1',
          freepbxSettings,
          timeoutMs: 15000,
        });

        const ok = String(output || '').trim() === '1';
        if (!ok) {
          throw new Error('Unexpected MySQL test response over SSH.');
        }

        return { ok: true, mode };
      });
    } catch (error) {
      logger.error({ error: error.message, mode }, 'Live MySQL access test over SSH failed');
      throw new Error(`Failed to verify live MySQL access over SSH: ${error.message}`);
    }
  }

  static async listCdrRecords({ since, limit = 1000, freepbxSettings, pbxTimezone }) {
    if (!this.isEnabled(freepbxSettings)) {
      throw new Error('FreePBX CDR integration is not configured');
    }

    let connection;
    try {
      connection = await this.createConnection(freepbxSettings);
      
      let sql = `
        SELECT 
          uniqueid,
          calldate,
          clid,
          src,
          dst,
          dcontext,
          channel,
          dstchannel,
          lastapp,
          lastdata,
          duration,
          billsec,
          disposition,
          accountcode,
          userfield,
          did,
          recordingfile,
          cnum,
          cnam,
          outbound_cnum,
          outbound_cnam,
          dst_cnam,
          linkedid,
          peeraccount,
          sequence,
          UNIX_TIMESTAMP(calldate) AS occurred_epoch
        FROM cdr
        WHERE dstchannel IS NOT NULL
          AND dstchannel != ''
          AND lastapp = 'Dial'
      `;

      const params = [];
      
      if (since) {
        // Filter by the true UTC instant using MySQL's own clock. FROM_UNIXTIME converts the epoch
        // into the session timezone calldate is stored in, so the boundary is correct regardless of
        // the PBX/OS timezone (no client-side timezone guessing).
        const sinceEpoch = Math.floor(Date.parse(since) / 1000);
        if (Number.isFinite(sinceEpoch)) {
          sql += ' AND calldate > FROM_UNIXTIME(?)';
          params.push(sinceEpoch);
          logger.debug(`🔍 CDR Query filtering by: calldate > FROM_UNIXTIME(${sinceEpoch}) (from UTC: ${since})`);
        } else {
          logger.debug(`🔍 CDR Query fetching ALL calls (unparseable since: ${since})`);
        }
      } else {
        logger.debug(`🔍 CDR Query fetching ALL calls (no since filter)`);
      }

      sql += ' ORDER BY calldate DESC LIMIT ?';
      params.push(limit);
      
      logger.debug(`📊 Full SQL query:`, sql.replace(/\s+/g, ' '));

      const [rows] = await connection.execute(sql, params);
      
      if (rows.length > 0) {
        logger.debug(`📅 Sample CDR calldate from MySQL: "${rows[0].calldate}"`);
      }

      // FreePBX can emit multiple "Dial" legs for the same uniqueid (ring groups, multiple attempts).
      // When that happens, prefer the "best" leg so we don't ingest a NO ANSWER leg when an
      // ANSWERED leg exists for the same call.
      const bestRows = this.selectBestLegPerUniqueId(rows);

      return bestRows.map(row => this.normalizeCdrRow(row));
    } catch (error) {
      logger.error({ error: error.message }, 'Failed to query CDR records');
      throw new Error(`Failed to query CDR records: ${error.message}`);
    } finally {
      if (connection) {
        await connection.end();
      }
    }
  }

  static selectBestLegPerUniqueId(rows) {
    const byId = new Map();

    const score = (row) => {
      const disposition = String(row?.disposition || '').toUpperCase().trim();
      const answered = disposition === 'ANSWERED';
      const hasRecording = Boolean(String(row?.recordingfile || '').trim());
      const billsec = Number(row?.billsec || 0);
      // Weighted preference: answered + recordingfile > answered > recordingfile > longer billsec.
      return (answered ? 1000 : 0) + (hasRecording ? 100 : 0) + Math.min(Math.max(billsec, 0), 60);
    };

    const compare = (a, b) => {
      const sa = score(a);
      const sb = score(b);
      if (sa !== sb) return sa - sb;
      const seqA = Number(a?.sequence || 0);
      const seqB = Number(b?.sequence || 0);
      if (seqA !== seqB) return seqA - seqB;
      const ta = a?.calldate ? new Date(a.calldate).getTime() : 0;
      const tb = b?.calldate ? new Date(b.calldate).getTime() : 0;
      return ta - tb;
    };

    for (const row of rows) {
      const key = row?.uniqueid;
      if (!key) continue;
      const existing = byId.get(key);
      if (!existing) {
        byId.set(key, row);
        continue;
      }
      // Keep whichever compares higher
      if (compare(existing, row) < 0) {
        byId.set(key, row);
      }
    }

    return Array.from(byId.values());
  }

  static normalizeCdrRow(row) {
    return {
      uniqueid: row.uniqueid,
      calldate: row.calldate,
      occurredEpoch: row.occurred_epoch ?? null,
      callerNumber: row.cnum || row.src,
      callerName: row.cnam || this.parseCnam(row.clid) || null,
      calleeNumber: row.dst,
      calleeName: row.dst_cnam || null,
      duration: row.duration,
      billsec: row.billsec,
      disposition: row.disposition,
      recordingfile: row.recordingfile,
      channel: row.channel,
      dstchannel: row.dstchannel,
      did: row.did,
      linkedid: row.linkedid,
      rawCdr: row,
    };
  }

  static normalizePbxHistoryRow(row, pbxTimezone) {
    const base = this.normalizeCdrRow(row);
    // Prefer the true UTC instant computed by MySQL (UNIX_TIMESTAMP(calldate) as occurred_epoch),
    // which interprets calldate in the exact timezone it was stored in — correct on every PBX
    // regardless of OS/system timezone. Fall back to the timezone-based derivation only if the
    // epoch is unavailable (e.g. an older query path or a pre-1970/post-2038 value).
    const epochSec = Number.parseInt(String(row?.occurred_epoch ?? '').trim(), 10);
    let occurredAt;
    let occurredAtMs;
    if (Number.isFinite(epochSec) && epochSec > 0) {
      occurredAtMs = epochSec * 1000;
      occurredAt = new Date(occurredAtMs).toISOString();
    } else {
      occurredAt = this.deriveOccurredAt(row, pbxTimezone);
      occurredAtMs = Date.parse(String(occurredAt || ''));
    }

    return {
      uniqueid: String(base.uniqueid || ''),
      calldate: String(base.calldate || ''),
      timestamp: Number.isFinite(occurredAtMs) ? Math.floor(occurredAtMs / 1000) : 0,
      occurredAt,
      callerNumber: String(base.callerNumber || ''),
      callerName: base.callerName || '',
      dialedNumber: String(base.did || base.calleeNumber || ''),
      calleeNumber: String(base.calleeNumber || ''),
      calleeName: base.calleeName || '',
      src: String(row?.src || ''),
      cnum: String(row?.cnum || ''),
      dcontext: String(row?.dcontext || ''),
      channel: String(row?.channel || ''),
      dstchannel: String(row?.dstchannel || ''),
      duration: Number(base.duration || 0),
      billsec: Number(base.billsec || 0),
      disposition: String(base.disposition || ''),
      did: String(base.did || ''),
      recordingfile: String(base.recordingfile || ''),
      hasRecording: Boolean(String(base.recordingfile || '').trim()),
    };
  }

  static buildPbxLegScoreSql(alias) {
    return `(
      CASE WHEN UPPER(COALESCE(${alias}.disposition, '')) = 'ANSWERED' THEN 1000 ELSE 0 END
      + CASE WHEN COALESCE(${alias}.recordingfile, '') != '' THEN 100 ELSE 0 END
      + LEAST(GREATEST(COALESCE(${alias}.billsec, 0), 0), 60)
    )`;
  }

  static buildPbxHistoryWhereSql({
    alias,
    startEpoch,
    endEpoch,
    source = '',
    destination = '',
    disposition = '',
    includeFilters = true,
  }) {
    // Compare calldate against instant boundaries computed by MySQL itself. FROM_UNIXTIME converts
    // the UTC epoch into the same session timezone that calldate was written in, so the range is
    // correct regardless of the PBX/OS timezone (no client-side timezone guessing). The arguments
    // are constants, so the calldate index remains usable.
    const startSec = Math.floor(Number(startEpoch));
    const endSec = Math.floor(Number(endEpoch));
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) {
      throw new Error('Invalid epoch range for CDR query.');
    }
    const clauses = [
      `${alias}.dstchannel IS NOT NULL`,
      `${alias}.dstchannel != ''`,
      `${alias}.lastapp = 'Dial'`,
      `${alias}.calldate >= FROM_UNIXTIME(${startSec})`,
      `${alias}.calldate <= FROM_UNIXTIME(${endSec})`,
    ];

    if (includeFilters) {
      const normalizedSource = String(source || '').trim().toLowerCase();
      if (normalizedSource) {
        const likeValue = `%${String(normalizedSource).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
        const quoted = this.sqlQuote(likeValue);
        clauses.push(
          `(` +
            `LOWER(COALESCE(NULLIF(${alias}.cnum, ''), ${alias}.src, '')) LIKE ${quoted} ESCAPE '\\\\' ` +
            `OR LOWER(COALESCE(NULLIF(${alias}.cnam, ''), '')) LIKE ${quoted} ESCAPE '\\\\' ` +
            `OR LOWER(COALESCE(${alias}.clid, '')) LIKE ${quoted} ESCAPE '\\\\'` +
          `)`
        );
      }

      const normalizedDestination = String(destination || '').trim().toLowerCase();
      if (normalizedDestination) {
        const likeValue = `%${String(normalizedDestination).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
        const quoted = this.sqlQuote(likeValue);
        clauses.push(
          `(` +
            `LOWER(COALESCE(NULLIF(${alias}.did, ''), ${alias}.dst, '')) LIKE ${quoted} ESCAPE '\\\\' ` +
            `OR LOWER(COALESCE(${alias}.dst, '')) LIKE ${quoted} ESCAPE '\\\\' ` +
            `OR LOWER(COALESCE(${alias}.dst_cnam, '')) LIKE ${quoted} ESCAPE '\\\\'` +
          `)`
        );
      }

      const normalizedDisposition = String(disposition || '').trim().toUpperCase();
      if (normalizedDisposition) {
        clauses.push(`UPPER(COALESCE(${alias}.disposition, '')) = ${this.sqlQuote(normalizedDisposition)}`);
      }
    }

    return clauses.join('\n        AND ');
  }

  static buildBetterLegSql(currentAlias, candidateAlias) {
    const currentScore = this.buildPbxLegScoreSql(currentAlias);
    const candidateScore = this.buildPbxLegScoreSql(candidateAlias);

    return `(
      ${candidateScore} > ${currentScore}
      OR (
        ${candidateScore} = ${currentScore}
        AND COALESCE(${candidateAlias}.sequence, 0) > COALESCE(${currentAlias}.sequence, 0)
      )
      OR (
        ${candidateScore} = ${currentScore}
        AND COALESCE(${candidateAlias}.sequence, 0) = COALESCE(${currentAlias}.sequence, 0)
        AND ${candidateAlias}.calldate > ${currentAlias}.calldate
      )
    )`;
  }

  static escapeRegex(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  static buildExtensionScopeSql(alias, extensionNumbers = []) {
    const normalized = Array.from(new Set(
      (Array.isArray(extensionNumbers) ? extensionNumbers : [])
        .map((value) => String(value || '').trim())
        .filter(Boolean)
    ));

    if (normalized.length === 0) {
      return '0 = 1';
    }

    const inList = normalized.map((value) => this.sqlQuote(value)).join(', ');
    const extensionRegex = normalized.map((value) => this.escapeRegex(value)).join('|');
    const channelRegex = this.sqlQuote(`^(PJSIP|SIP)/(${extensionRegex})(-|$)`);

    return `(
      COALESCE(NULLIF(${alias}.cnum, ''), ${alias}.src, '') IN (${inList})
      OR COALESCE(${alias}.src, '') IN (${inList})
      OR COALESCE(${alias}.dst, '') IN (${inList})
      OR COALESCE(${alias}.channel, '') REGEXP ${channelRegex}
      OR COALESCE(${alias}.dstchannel, '') REGEXP ${channelRegex}
    )`;
  }

  static getPbxHistoryColumnNames() {
    return [
      'uniqueid',
      'calldate',
      'clid',
      'src',
      'dst',
      'dcontext',
      'channel',
      'dstchannel',
      'lastapp',
      'lastdata',
      'duration',
      'billsec',
      'disposition',
      'did',
      'recordingfile',
      'cnum',
      'cnam',
      'outbound_cnum',
      'outbound_cnam',
      'dst_cnam',
      'linkedid',
      'peeraccount',
      'sequence',
      'occurred_epoch',
    ];
  }

  static parseMysqlTabularRows(output, columnNames) {
    return String(output || '')
      .split('\n')
      .map((line) => String(line || '').trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split('\t');
        if (parts.length < columnNames.length) return null;
        return columnNames.reduce((row, columnName, index) => {
          row[columnName] = parts[index] ?? '';
          return row;
        }, {});
      })
      .filter(Boolean);
  }

  static async runMysqlQueryOverSsh({ conn, sql, freepbxSettings, timeoutMs = 45000 }) {
    if (!this.hasSshMysqlAccess(freepbxSettings)) {
      throw new Error('FreePBX SSH access is required for live PBX call history.');
    }

    const sqlB64 = Buffer.from(String(sql || ''), 'utf8').toString('base64');
    const mysqlDb = FreePbxSshService.shellEscape(freepbxSettings.mysql_database || 'asteriskcdrdb');
    const sshUser = String(freepbxSettings?.ssh_username || '').trim();
    const cmd = sshUser === 'root'
      ? `bash -lc "printf %s ${FreePbxSshService.shellEscape(sqlB64)} | base64 -d | mysql -u root ${mysqlDb} -B -N --raw --skip-column-names"`
      : (() => {
          const mysqlPwd = FreePbxSshService.shellEscape(freepbxSettings.mysql_password || '');
          const mysqlUser = FreePbxSshService.shellEscape(freepbxSettings.mysql_username || '');
          const mysqlHost = FreePbxSshService.shellEscape(freepbxSettings.mysql_host || '127.0.0.1');
          const mysqlPort = Number(freepbxSettings.mysql_port) || 3306;
          return `bash -lc "printf %s ${FreePbxSshService.shellEscape(sqlB64)} | base64 -d | MYSQL_PWD=${mysqlPwd} mysql -h ${mysqlHost} -P ${mysqlPort} -u ${mysqlUser} ${mysqlDb} -B -N --raw --skip-column-names"`;
        })();
    const { stdout } = await FreePbxSshService.execWithTimeout(conn, cmd, timeoutMs);
    return String(stdout || '');
  }

  static async listPbxCallHistory({
    startDate,
    endDate,
    timeZone,
    page = 1,
    limit = 20,
    source = '',
    destination = '',
    disposition = '',
    freepbxSettings,
    extensionNumbers = null,
  }) {
    if (!startDate || !endDate) {
      throw new Error('startDate and endDate are required.');
    }

    const requestedTimeZone = String(timeZone || 'UTC').trim() || 'UTC';
    if (!this.validateTimeZone(requestedTimeZone)) {
      throw new Error('Invalid timeZone parameter.');
    }

    const pbxTimezone = this.resolveCdrTimezone(freepbxSettings);
    const rangeStartIso = this.localDateBoundaryToUtc(String(startDate), requestedTimeZone, false);
    const rangeEndIso = this.localDateBoundaryToUtc(String(endDate), requestedTimeZone, true);
    const rangeStartMs = Date.parse(rangeStartIso);
    const rangeEndMs = Date.parse(rangeEndIso);

    if (!Number.isFinite(rangeStartMs) || !Number.isFinite(rangeEndMs)) {
      throw new Error('Invalid date range.');
    }
    if (rangeStartMs > rangeEndMs) {
      throw new Error('startDate must be before or equal to endDate.');
    }

    const rangeStartEpoch = Math.floor(rangeStartMs / 1000);
    const rangeEndEpoch = Math.floor(rangeEndMs / 1000);
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (safePage - 1) * safeLimit;
    const whereParts = [
      this.buildPbxHistoryWhereSql({
        alias: 't',
        startEpoch: rangeStartEpoch,
        endEpoch: rangeEndEpoch,
        source,
        destination,
        disposition,
        includeFilters: true,
      }),
    ];
    if (Array.isArray(extensionNumbers) && extensionNumbers.length > 0) {
      whereParts.push(this.buildExtensionScopeSql('t', extensionNumbers));
    }
    const currentWhereSql = whereParts.join('\n        AND ');
    const candidateWhereSql = this.buildPbxHistoryWhereSql({
      alias: 'better',
      startEpoch: rangeStartEpoch,
      endEpoch: rangeEndEpoch,
      includeFilters: false,
    });
    const betterLegSql = this.buildBetterLegSql('t', 'better');
    const countSql = `
      SELECT COUNT(*)
      FROM cdr t
      LEFT JOIN cdr better
        ON better.uniqueid = t.uniqueid
       AND ${candidateWhereSql}
       AND ${betterLegSql}
      WHERE ${currentWhereSql}
        AND better.uniqueid IS NULL
    `.trim();
    const rowsSql = `
      SELECT
        COALESCE(t.uniqueid, ''),
        DATE_FORMAT(t.calldate, '%Y-%m-%d %H:%i:%s'),
        COALESCE(REPLACE(REPLACE(t.clid, CHAR(9), ' '), CHAR(10), ' '), ''),
        COALESCE(t.src, ''),
        COALESCE(t.dst, ''),
        COALESCE(t.dcontext, ''),
        COALESCE(t.channel, ''),
        COALESCE(t.dstchannel, ''),
        COALESCE(t.lastapp, ''),
        COALESCE(t.lastdata, ''),
        COALESCE(t.duration, 0),
        COALESCE(t.billsec, 0),
        COALESCE(t.disposition, ''),
        COALESCE(t.did, ''),
        COALESCE(t.recordingfile, ''),
        COALESCE(t.cnum, ''),
        COALESCE(t.cnam, ''),
        COALESCE(t.outbound_cnum, ''),
        COALESCE(t.outbound_cnam, ''),
        COALESCE(t.dst_cnam, ''),
        COALESCE(t.linkedid, ''),
        COALESCE(t.peeraccount, ''),
        COALESCE(t.sequence, 0),
        UNIX_TIMESTAMP(t.calldate)
      FROM cdr t
      LEFT JOIN cdr better
        ON better.uniqueid = t.uniqueid
       AND ${candidateWhereSql}
       AND ${betterLegSql}
      WHERE ${currentWhereSql}
        AND better.uniqueid IS NULL
      ORDER BY t.calldate DESC
      LIMIT ${safeLimit} OFFSET ${offset}
    `.trim();

    return FreePbxSshService.withConnection(freepbxSettings, async (conn) => {
      const countOut = await this.runMysqlQueryOverSsh({
        conn,
        sql: countSql,
        freepbxSettings,
      });
      const rowsOut = await this.runMysqlQueryOverSsh({
        conn,
        sql: rowsSql,
        freepbxSettings,
      });
      const total = Number.parseInt(String(countOut || '').trim(), 10) || 0;

      const columnNames = this.getPbxHistoryColumnNames();
      const calls = this.parseMysqlTabularRows(rowsOut, columnNames)
        .map((row) => this.normalizePbxHistoryRow(row, pbxTimezone));

      return {
        calls,
        pagination: {
          page: safePage,
          limit: safeLimit,
          total,
          totalPages: Math.ceil(total / safeLimit),
        },
      };
    });
  }

  static async listScopedCalls({
    startDate,
    endDate,
    timeZone,
    limit = null,
    freepbxSettings,
    extensionNumbers = [],
  }) {
    if (!startDate || !endDate) {
      throw new Error('startDate and endDate are required.');
    }

    const normalizedExtensions = Array.from(new Set(
      (Array.isArray(extensionNumbers) ? extensionNumbers : [])
        .map((value) => String(value || '').trim())
        .filter(Boolean)
    ));
    if (normalizedExtensions.length === 0) {
      return [];
    }

    const requestedTimeZone = String(timeZone || 'UTC').trim() || 'UTC';
    if (!this.validateTimeZone(requestedTimeZone)) {
      throw new Error('Invalid timeZone parameter.');
    }

    const pbxTimezone = this.resolveCdrTimezone(freepbxSettings);
    const rangeStartIso = this.localDateBoundaryToUtc(String(startDate), requestedTimeZone, false);
    const rangeEndIso = this.localDateBoundaryToUtc(String(endDate), requestedTimeZone, true);
    const rangeStartMs = Date.parse(rangeStartIso);
    const rangeEndMs = Date.parse(rangeEndIso);

    if (!Number.isFinite(rangeStartMs) || !Number.isFinite(rangeEndMs)) {
      throw new Error('Invalid date range.');
    }
    if (rangeStartMs > rangeEndMs) {
      throw new Error('startDate must be before or equal to endDate.');
    }

    const rangeStartEpoch = Math.floor(rangeStartMs / 1000);
    const rangeEndEpoch = Math.floor(rangeEndMs / 1000);
    const currentWhereSql = [
      this.buildPbxHistoryWhereSql({
        alias: 't',
        startEpoch: rangeStartEpoch,
        endEpoch: rangeEndEpoch,
        includeFilters: false,
      }),
      this.buildExtensionScopeSql('t', normalizedExtensions),
    ].join('\n        AND ');
    const candidateWhereSql = this.buildPbxHistoryWhereSql({
      alias: 'better',
      startEpoch: rangeStartEpoch,
      endEpoch: rangeEndEpoch,
      includeFilters: false,
    });
    const betterLegSql = this.buildBetterLegSql('t', 'better');
    const safeLimit = limit == null ? null : Math.max(1, parseInt(limit, 10) || 0);
    const rowsSql = `
      SELECT
        COALESCE(t.uniqueid, ''),
        DATE_FORMAT(t.calldate, '%Y-%m-%d %H:%i:%s'),
        COALESCE(REPLACE(REPLACE(t.clid, CHAR(9), ' '), CHAR(10), ' '), ''),
        COALESCE(t.src, ''),
        COALESCE(t.dst, ''),
        COALESCE(t.dcontext, ''),
        COALESCE(t.channel, ''),
        COALESCE(t.dstchannel, ''),
        COALESCE(t.lastapp, ''),
        COALESCE(t.lastdata, ''),
        COALESCE(t.duration, 0),
        COALESCE(t.billsec, 0),
        COALESCE(t.disposition, ''),
        COALESCE(t.did, ''),
        COALESCE(t.recordingfile, ''),
        COALESCE(t.cnum, ''),
        COALESCE(t.cnam, ''),
        COALESCE(t.outbound_cnum, ''),
        COALESCE(t.outbound_cnam, ''),
        COALESCE(t.dst_cnam, ''),
        COALESCE(t.linkedid, ''),
        COALESCE(t.peeraccount, ''),
        COALESCE(t.sequence, 0),
        UNIX_TIMESTAMP(t.calldate)
      FROM cdr t
      LEFT JOIN cdr better
        ON better.uniqueid = t.uniqueid
       AND ${candidateWhereSql}
       AND ${betterLegSql}
      WHERE ${currentWhereSql}
        AND better.uniqueid IS NULL
      ORDER BY t.calldate DESC
      ${safeLimit ? `LIMIT ${safeLimit}` : ''}
    `.trim();

    return FreePbxSshService.withConnection(freepbxSettings, async (conn) => {
      const rowsOut = await this.runMysqlQueryOverSsh({
        conn,
        sql: rowsSql,
        freepbxSettings,
      });

      return this.parseMysqlTabularRows(rowsOut, this.getPbxHistoryColumnNames())
        .map((row) => this.normalizePbxHistoryRow(row, pbxTimezone));
    });
  }

  static async downloadRecording(recordingPath, freepbxSettings) {
    // Download via SSH/SFTP only
    const remotePath = FreePbxSshService.resolveRemotePath(recordingPath, freepbxSettings);
    return await FreePbxSshService.downloadRecording(remotePath, freepbxSettings);
  }

  static async getCdrCalls({ page = 1, limit = 50, userId, freepbxSettings }) {
    if (!this.isEnabled(freepbxSettings)) {
      return { calls: [], total: 0, page, limit };
    }

    let connection;
    try {
      connection = await this.createConnection(freepbxSettings);
      
      // Get total count
      const [countResult] = await connection.execute(
        `SELECT COUNT(*) as total
         FROM cdr
         WHERE dstchannel IS NOT NULL
           AND dstchannel != ''
           AND lastapp = 'Dial'`
      );
      const total = countResult[0]?.total || 0;

      // Get paginated records
      const offset = (page - 1) * limit;
      const [rows] = await connection.execute(
        `SELECT * FROM cdr 
         WHERE dstchannel IS NOT NULL
           AND dstchannel != ''
           AND lastapp = 'Dial'
         ORDER BY calldate DESC 
         LIMIT ? OFFSET ?`,
        [limit, offset]
      );

      const calls = rows.map(row => this.normalizeCdrRow(row));

      return {
        calls,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      };
    } catch (error) {
      logger.error({ error: error.message }, 'Failed to get paginated CDR calls');
      throw new Error(`Failed to get CDR calls: ${error.message}`);
    } finally {
      if (connection) {
        await connection.end();
      }
    }
  }
}

