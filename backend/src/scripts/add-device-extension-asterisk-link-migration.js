import { query, getPool, closePool } from '../config/database.js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function addDeviceExtensionAsteriskLink() {
  console.log('🔄 Adding asterisk_device_username column to device_extensions table...');

  try {
    getPool();

    const migrationPath = join(__dirname, '../config/migrations/add-device-extension-asterisk-link.sql');
    const migrationSQL = readFileSync(migrationPath, 'utf8');

    await query(migrationSQL);

    const result = await query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_name = 'device_extensions' AND column_name = 'asterisk_device_username'
    `);
    if (result.rows.length > 0) {
      console.log('✅ Verified: device_extensions.asterisk_device_username exists');
    } else {
      console.log('⚠️  Warning: Could not verify asterisk_device_username column');
    }
  } catch (error) {
    console.error('❌ Error adding asterisk_device_username column:', error.message);
    throw error;
  } finally {
    await closePool();
  }
}

addDeviceExtensionAsteriskLink();
