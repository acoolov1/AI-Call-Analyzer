import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { closePool, getPool, query } from '../config/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function runMigration() {
  console.log('Running Google email integration migration...');

  try {
    getPool();

    const migrationPath = join(__dirname, '../config/migrations/add-google-email-integration.sql');
    const sql = readFileSync(migrationPath, 'utf8');

    await query(sql);

    const tableCheck = await query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_name = 'google_email_integrations'`
    );

    const permissionCheck = await query(
      `SELECT key
       FROM permissions
       WHERE key IN ('email_integration.view', 'email_integration.edit')
       ORDER BY key`
    );

    if (tableCheck.rows.length > 0) {
      console.log('Verified google_email_integrations table exists.');
    }

    console.log(
      `Verified ${permissionCheck.rows.length} email integration permission keys.`
    );

    console.log('Google email integration migration completed successfully.');
  } catch (error) {
    console.error('Google email integration migration failed:', error.message);
    throw error;
  } finally {
    await closePool();
  }
}

runMigration();
