import pg from 'pg';
import { config } from './env.ts';
import { logger } from '../utils/logger.ts';

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: config.database.url,
      // Core DB is now local PostgreSQL (direct connection, no external pooler cap), so we can
      // keep a larger pool. Postgres default max_connections is 100; 20 leaves ample headroom
      // for one-off scripts and the separate Asterisk pool.
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      // Tables are organized into schemas (core/asterisk) with globally-unique names, so
      // unqualified table names in model queries resolve via search_path without any rewrites.
      options: '-c search_path=core,asterisk,public',
    });

    pool.on('error', (err) => {
      logger.error({ err }, 'Unexpected error on idle database client');
    });

    // Test connection
    pool.query('SELECT NOW()', (err) => {
      if (err) {
        logger.error({ err }, 'Database connection failed');
      } else {
        logger.info('Database connected successfully');
      }
    });
  }

  return pool;
}

export async function query(text: string, params?: unknown[]) {
  const start = Date.now();
  try {
    const res = await getPool().query(text, params);
    const duration = Date.now() - start;
    logger.debug({
      query: text.substring(0, 100),
      duration,
      rows: res.rowCount,
    }, 'Database query executed');
    return res;
  } catch (error) {
    logger.error({ error, query: text }, 'Database query failed');
    throw error;
  }
}

// Graceful shutdown
export async function closePool() {
  if (pool) {
    await pool.end();
    logger.info('Database pool closed');
  }
}

