import { query, getPool, closePool } from '../config/database.js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Add self-hosted auth fields to users + password_reset_tokens (local core database).
async function run() {
  console.log('Adding self-hosted auth fields (users.password_hash, password_reset_tokens)...');
  try {
    getPool();

    const migrationSQL = readFileSync(
      join(__dirname, '../config/migrations/add-user-auth-fields.sql'),
      'utf8'
    );
    await query(migrationSQL);
    console.log('DDL applied.');

    const counts = await query(`
      SELECT count(*) FILTER (WHERE password_hash IS NOT NULL) AS with_hash,
             count(*) AS total
        FROM public.users
    `);
    console.log('users with password_hash:', counts.rows[0]);
  } catch (error) {
    console.error('Migration failed:', error.message);
    throw error;
  } finally {
    await closePool();
  }
}

run().then(() => process.exit(0)).catch(() => process.exit(1));
