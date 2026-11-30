import { query } from '../../config/database.js';

// Schemas that make up the wisecall database (see PHASE_C migration).
const APP_SCHEMAS = ['core', 'ai', 'freepbx', 'asterisk', 'public'];

const resourceStatus = (percent, warn = 70, critical = 90) => {
  if (percent >= critical) return 'critical';
  if (percent >= warn) return 'warning';
  return 'healthy';
};

const formatDuration = (seconds) => {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${d}d ${h}h ${m}m`;
};

export class AdminDatabaseController {
  /**
   * Single snapshot of database health + security + schema/table overview.
   * GET /api/v1/admin/database
   */
  static async getDatabaseMetrics(req, res) {
    try {
      const timestamp = Date.now();

      // --- Server + size ---
      const serverRes = await query(
        `SELECT current_setting('server_version') AS version,
                EXTRACT(EPOCH FROM (now() - pg_postmaster_start_time()))::float8 AS uptime_seconds,
                pg_database_size(current_database())::float8 AS size_bytes,
                pg_size_pretty(pg_database_size(current_database())) AS size_pretty,
                current_database() AS name`
      );
      const srv = serverRes.rows[0];

      // --- Connections ---
      const connRes = await query(
        `SELECT
            count(*) FILTER (WHERE state = 'active')::int AS active,
            count(*) FILTER (WHERE state = 'idle')::int AS idle,
            count(*)::int AS total,
            current_setting('max_connections')::int AS max
         FROM pg_stat_activity
         WHERE datname = current_database()`
      );
      const conn = connRes.rows[0];
      const connPercent = conn.max > 0 ? (conn.total / conn.max) * 100 : 0;

      // --- Performance counters ---
      const perfRes = await query(
        `SELECT
            ROUND(100 * sum(blks_hit)::numeric / NULLIF(sum(blks_hit) + sum(blks_read), 0), 2)::float8 AS cache_hit_ratio,
            sum(xact_commit)::float8 AS commits,
            sum(xact_rollback)::float8 AS rollbacks,
            sum(deadlocks)::float8 AS deadlocks,
            sum(temp_files)::float8 AS temp_files,
            sum(temp_bytes)::float8 AS temp_bytes
         FROM pg_stat_database
         WHERE datname = current_database()`
      );
      const perf = perfRes.rows[0];
      const cacheHit = perf.cache_hit_ratio == null ? 100 : Number(perf.cache_hit_ratio);
      const totalTxn = Number(perf.commits || 0) + Number(perf.rollbacks || 0);
      const rollbackRatio = totalTxn > 0 ? (Number(perf.rollbacks || 0) / totalTxn) * 100 : 0;

      const longestRes = await query(
        `SELECT COALESCE(EXTRACT(EPOCH FROM max(now() - query_start)), 0)::float8 AS seconds
         FROM pg_stat_activity
         WHERE state = 'active' AND datname = current_database() AND pid <> pg_backend_pid()`
      );
      const longestQuerySeconds = Number(longestRes.rows[0].seconds || 0);

      // cache hit: cumulative since last stats reset. A big bulk load (e.g. the restore)
      // depresses it and it recovers slowly, so thresholds are pragmatic rather than textbook-99.
      const cacheStatus = cacheHit >= 90 ? 'healthy' : cacheHit >= 80 ? 'warning' : 'critical';
      const connStatus = resourceStatus(connPercent, 70, 90);

      // --- Security ---
      const secCfgRes = await query(
        `SELECT current_setting('listen_addresses') AS listen_addresses,
                current_setting('ssl') AS ssl`
      );
      const secCfg = secCfgRes.rows[0];
      const listenAddresses = secCfg.listen_addresses || '';
      const localhostOnly = listenAddresses
        .split(',')
        .map((s) => s.trim())
        .every((a) => a === 'localhost' || a === '127.0.0.1' || a === '::1');

      const nonLocalRes = await query(
        `SELECT COALESCE(array_agg(DISTINCT host(client_addr)), ARRAY[]::text[]) AS addrs
         FROM pg_stat_activity
         WHERE client_addr IS NOT NULL
           AND client_addr NOT IN ('127.0.0.1'::inet, '::1'::inet)`
      );
      const nonLocalConnections = nonLocalRes.rows[0].addrs || [];

      const superRes = await query(
        `SELECT COALESCE(array_agg(rolname::text ORDER BY rolname), ARRAY[]::text[]) AS roles FROM pg_roles WHERE rolsuper`
      );
      const loginRes = await query(`SELECT count(*)::int AS c FROM pg_roles WHERE rolcanlogin`);
      const extRes = await query(
        `SELECT COALESCE(array_agg(extname::text ORDER BY extname), ARRAY[]::text[]) AS exts FROM pg_extension`
      );
      const rlsRes = await query(
        `SELECT count(*)::int AS enabled
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind = 'r' AND n.nspname = ANY($1) AND c.relrowsecurity`,
        [APP_SCHEMAS]
      );

      const securityFindings = [];
      if (!localhostOnly) securityFindings.push('Postgres is listening on non-local addresses');
      if (nonLocalConnections.length > 0) securityFindings.push(`${nonLocalConnections.length} non-local connection(s)`);
      if ((superRes.rows[0].roles || []).length > 1) securityFindings.push('More than one superuser role');
      const securityStatus = securityFindings.length === 0 ? 'healthy' : 'warning';

      // --- Schema / table overview ---
      const tablesRes = await query(
        `SELECT n.nspname AS schema,
                c.relname AS name,
                GREATEST(COALESCE(s.n_live_tup, 0), 0)::bigint AS rows,
                pg_total_relation_size(c.oid)::float8 AS size_bytes,
                pg_size_pretty(pg_total_relation_size(c.oid)) AS size_pretty,
                (SELECT count(*)::int FROM information_schema.columns col
                   WHERE col.table_schema = n.nspname AND col.table_name = c.relname) AS columns
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
         WHERE c.relkind = 'r' AND n.nspname = ANY($1)
         ORDER BY n.nspname, c.relname`,
        [APP_SCHEMAS]
      );

      const schemaMap = new Map();
      for (const name of APP_SCHEMAS) schemaMap.set(name, { name, tableCount: 0, sizeBytes: 0, tables: [] });
      for (const row of tablesRes.rows) {
        const entry = schemaMap.get(row.schema);
        if (!entry) continue;
        entry.tableCount += 1;
        entry.sizeBytes += Number(row.size_bytes || 0);
        entry.tables.push({
          schema: row.schema,
          name: row.name,
          rows: Number(row.rows || 0),
          sizeBytes: Number(row.size_bytes || 0),
          sizePretty: row.size_pretty,
          columns: row.columns,
        });
      }
      // Only surface schemas that actually have tables (keeps empty `public` out of the way).
      const schemas = Array.from(schemaMap.values()).filter((s) => s.tableCount > 0);

      // --- Overall status (worst wins) ---
      const rank = { healthy: 0, warning: 1, critical: 2, error: 3 };
      const overall = [connStatus, cacheStatus, securityStatus, longestQuerySeconds > 300 ? 'warning' : 'healthy']
        .reduce((worst, s) => (rank[s] > rank[worst] ? s : worst), 'healthy');

      res.json({
        timestamp,
        status: overall,
        server: {
          name: srv.name,
          version: srv.version,
          uptimeSeconds: Math.floor(Number(srv.uptime_seconds || 0)),
          uptimeFormatted: formatDuration(Number(srv.uptime_seconds || 0)),
          sizeBytes: Number(srv.size_bytes || 0),
          sizePretty: srv.size_pretty,
        },
        connections: {
          active: conn.active,
          idle: conn.idle,
          total: conn.total,
          max: conn.max,
          percentUsed: Math.round(connPercent * 100) / 100,
          status: connStatus,
        },
        performance: {
          cacheHitRatio: Math.round(cacheHit * 100) / 100,
          cacheStatus,
          commits: Number(perf.commits || 0),
          rollbacks: Number(perf.rollbacks || 0),
          rollbackRatio: Math.round(rollbackRatio * 100) / 100,
          deadlocks: Number(perf.deadlocks || 0),
          tempFiles: Number(perf.temp_files || 0),
          tempBytes: Number(perf.temp_bytes || 0),
          longestQuerySeconds: Math.round(longestQuerySeconds),
        },
        security: {
          listenAddresses,
          localhostOnly,
          ssl: secCfg.ssl === 'on',
          nonLocalConnections,
          superusers: superRes.rows[0].roles || [],
          loginRoles: loginRes.rows[0].c,
          extensions: extRes.rows[0].exts || [],
          rlsEnabledTables: rlsRes.rows[0].enabled,
          status: securityStatus,
          findings: securityFindings,
        },
        schemas,
      });
    } catch (error) {
      console.error('Error fetching database metrics:', error);
      res.status(500).json({ error: 'Failed to fetch database metrics', message: error.message });
    }
  }

  /**
   * Detail for one table: columns, indexes, constraints.
   * GET /api/v1/admin/database/table?schema=&table=
   */
  static async getTableDetail(req, res) {
    try {
      const schema = String(req.query.schema || '');
      const table = String(req.query.table || '');

      if (!APP_SCHEMAS.includes(schema)) {
        return res.status(400).json({ error: 'Invalid schema' });
      }
      if (!table) {
        return res.status(400).json({ error: 'Missing table' });
      }

      // Confirm the table exists (parameterized — no string interpolation into SQL).
      const existsRes = await query(
        `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind = 'r' AND n.nspname = $1 AND c.relname = $2`,
        [schema, table]
      );
      if (existsRes.rowCount === 0) {
        return res.status(404).json({ error: 'Table not found' });
      }

      const columnsRes = await query(
        `SELECT
            col.column_name AS name,
            col.data_type AS type,
            col.is_nullable = 'YES' AS nullable,
            col.column_default AS default_value,
            col.ordinal_position AS position,
            EXISTS (
              SELECT 1 FROM information_schema.key_column_usage k
              JOIN information_schema.table_constraints tc
                ON tc.constraint_name = k.constraint_name AND tc.table_schema = k.table_schema
              WHERE tc.constraint_type = 'PRIMARY KEY'
                AND k.table_schema = col.table_schema AND k.table_name = col.table_name
                AND k.column_name = col.column_name
            ) AS is_primary_key,
            (
              SELECT ccu.table_schema || '.' || ccu.table_name || '.' || ccu.column_name
              FROM information_schema.key_column_usage k
              JOIN information_schema.table_constraints tc
                ON tc.constraint_name = k.constraint_name AND tc.table_schema = k.table_schema
              JOIN information_schema.constraint_column_usage ccu
                ON ccu.constraint_name = tc.constraint_name
              WHERE tc.constraint_type = 'FOREIGN KEY'
                AND k.table_schema = col.table_schema AND k.table_name = col.table_name
                AND k.column_name = col.column_name
              LIMIT 1
            ) AS references
         FROM information_schema.columns col
         WHERE col.table_schema = $1 AND col.table_name = $2
         ORDER BY col.ordinal_position`,
        [schema, table]
      );

      const indexesRes = await query(
        `SELECT indexname AS name, indexdef AS definition
         FROM pg_indexes
         WHERE schemaname = $1 AND tablename = $2
         ORDER BY indexname`,
        [schema, table]
      );

      res.json({
        schema,
        table,
        columns: columnsRes.rows.map((c) => ({
          name: c.name,
          type: c.type,
          nullable: c.nullable,
          default: c.default_value,
          isPrimaryKey: c.is_primary_key,
          references: c.references || null,
        })),
        indexes: indexesRes.rows.map((i) => ({
          name: i.name,
          definition: i.definition,
          unique: /CREATE UNIQUE INDEX/i.test(i.definition),
        })),
      });
    } catch (error) {
      console.error('Error fetching table detail:', error);
      res.status(500).json({ error: 'Failed to fetch table detail', message: error.message });
    }
  }
}
