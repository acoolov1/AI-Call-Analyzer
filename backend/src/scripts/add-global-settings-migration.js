import { query, getPool, closePool } from '../config/database.js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function addGlobalSettings() {
  console.log('🔄 Creating global_settings table...');

  try {
    getPool();

    const migrationPath = join(__dirname, '../config/migrations/add-global-settings.sql');
    const migrationSQL = readFileSync(migrationPath, 'utf8');

    await query(migrationSQL);

    const result = await query(`SELECT id FROM global_settings WHERE id = 'default'`);
    if (result.rows.length > 0) {
      console.log('✅ Verified: global_settings singleton row exists');
    } else {
      console.log('⚠️  Warning: Could not verify global_settings row');
    }
  } catch (error) {
    console.error('❌ Error creating global_settings table:', error.message);
    throw error;
  } finally {
    await closePool();
  }
}

addGlobalSettings();
