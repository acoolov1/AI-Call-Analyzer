import { getPool, query, closePool } from '../../../config/database.js';
import { logger } from '../../../utils/logger.js';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const DB_PACKAGE_DIR = path.dirname(require.resolve('@wisecall/db/package.json'));

async function run() {
  try {
    console.log('🔄 Seeding Asterisk integration permissions...');

    getPool();
    await new Promise((resolve) => setTimeout(resolve, 500));

    const sqlPath = path.join(DB_PACKAGE_DIR, 'migrations', 'core', 'add-asterisk-integration-permissions.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    await query(sql);

    console.log('✅ Asterisk integration permissions seeded successfully');
    await closePool();
    process.exit(0);
  } catch (error) {
    console.error('❌ Asterisk permissions migration failed:', error);
    logger.error({ error: error.message }, 'Failed to seed Asterisk integration permissions');
    await closePool();
    process.exit(1);
  }
}

run();
