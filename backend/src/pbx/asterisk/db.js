import pg from 'pg';
import { config } from '../../config/env.js';
import { logger } from '../../utils/logger.js';

const { Pool } = pg;

// Dedicated connection pool for the Asterisk domain. As of Phase C the Asterisk tables live
// in the `asterisk` schema of the single local `wisecall` database (folded in from the former
// standalone `wisecall_asterisk` DB). This pool pins search_path=asterisk so Asterisk model
// queries use unqualified table names (extensions, devices, tenants, servers, trunks). Core
// code uses the separate pool in ./database.js (search_path=core,ai,asterisk,...).
let asteriskPool = null;

export function isAsteriskDbConfigured() {
  return Boolean(config.asteriskDatabase?.url);
}

export function getAsteriskPool() {
  if (!isAsteriskDbConfigured()) {
    throw new Error(
      'ASTERISK_DATABASE_URL is not configured. The Asterisk integration requires its own local PostgreSQL database.'
    );
  }

  if (!asteriskPool) {
    asteriskPool = new Pool({
      connectionString: config.asteriskDatabase.url,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      // Asterisk tables live in the `asterisk` schema of the wisecall DB.
      options: '-c search_path=asterisk,public',
    });

    asteriskPool.on('error', (err) => {
      logger.error({ err }, 'Unexpected error on idle Asterisk database client');
    });

    asteriskPool.query('SELECT NOW()', (err) => {
      if (err) {
        logger.error({ err }, 'Asterisk database connection failed');
      } else {
        logger.info('Asterisk database connected successfully');
      }
    });
  }

  return asteriskPool;
}

export async function asteriskQuery(text, params) {
  const pool = getAsteriskPool();
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    logger.debug(
      { query: text.substring(0, 100), duration, rows: res.rowCount },
      'Asterisk database query executed'
    );
    return res;
  } catch (error) {
    logger.error({ error: error.message, query: text }, 'Asterisk database query failed');
    throw error;
  }
}

export async function closeAsteriskPool() {
  if (asteriskPool) {
    await asteriskPool.end();
    asteriskPool = null;
    logger.info('Asterisk database pool closed');
  }
}
