import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { asteriskQuery, closeAsteriskPool, isAsteriskDbConfigured } from '../db.js';
import { logger } from '../../../utils/logger.ts';

const require = createRequire(import.meta.url);
const DB_PACKAGE_DIR = path.dirname(require.resolve('@wisecall/db/package.json'));

/**
 * Apply every .sql file in packages/db/migrations/asterisk/ in lexical order against the
 * `asterisk` schema of the local `wisecall` database (the Asterisk pool pins
 * search_path=asterisk). Migrations are idempotent (CREATE TABLE IF NOT EXISTS /
 * CREATE SEQUENCE IF NOT EXISTS) and use unprefixed names (extensions, devices, …).
 * This is a MANUAL tool (run via `pnpm --filter @wisecall/backend setup-asterisk-db`); it is NOT run on boot.
 */
async function setupAsteriskDatabase() {
  if (!isAsteriskDbConfigured()) {
    throw new Error('ASTERISK_DATABASE_URL is not set. Configure the local Asterisk Postgres first.');
  }

  // Ensure the target schema exists (fresh box) before the search_path-scoped migrations run.
  await asteriskQuery('CREATE SCHEMA IF NOT EXISTS asterisk');

  const migrationsDir = path.join(DB_PACKAGE_DIR, 'migrations', 'asterisk');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    logger.info({ file }, 'Applying Asterisk migration');
    await asteriskQuery(sql);
  }

  logger.info({ count: files.length }, 'Asterisk database migrations applied');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  setupAsteriskDatabase()
    .then(async () => {
      logger.info('Asterisk database setup completed');
      await closeAsteriskPool();
      process.exit(0);
    })
    .catch(async (error) => {
      logger.error({ error: error.message }, 'Asterisk database setup failed');
      await closeAsteriskPool().catch(() => {});
      process.exit(1);
    });
}

export { setupAsteriskDatabase };
