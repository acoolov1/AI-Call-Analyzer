import { query, getPool, closePool } from '../config/database.js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function addAccountPbxPlatformColumn() {
  console.log('🔄 Adding pbx_platform column to accounts table...');

  try {
    getPool();

    const migrationPath = join(__dirname, '../config/migrations/add-account-pbx-platform.sql');
    const migrationSQL = readFileSync(migrationPath, 'utf8');

    await query(migrationSQL);

    console.log('✅ Successfully added pbx_platform column to accounts table');

    // Verify column exists.
    const result = await query(`
      SELECT column_name, data_type, column_default
      FROM information_schema.columns
      WHERE table_name = 'accounts' AND column_name = 'pbx_platform'
    `);
    if (result.rows.length > 0) {
      console.log('✅ Verified: pbx_platform column exists');
    } else {
      console.log('⚠️  Warning: Could not verify pbx_platform column');
    }

    // Report the platform split so the backfill is visible.
    const counts = await query(`
      SELECT pbx_platform, COUNT(*)::int AS count
      FROM accounts
      GROUP BY pbx_platform
      ORDER BY pbx_platform
    `);
    console.log('📊 Accounts by platform:', counts.rows);
  } catch (error) {
    console.error('❌ Error adding pbx_platform column:', error.message);
    throw error;
  } finally {
    await closePool();
  }
}

addAccountPbxPlatformColumn();
