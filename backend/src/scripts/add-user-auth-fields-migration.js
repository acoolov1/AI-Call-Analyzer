import { query, getPool, closePool } from '../config/database.js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Phase A: add self-hosted auth fields to users + password_reset_tokens, then backfill the
// bcrypt password hashes (and email-confirmed timestamps) from Supabase's auth.users. The
// backfill is guarded so it is a no-op after the data move to local Postgres (no auth schema).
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

    // Backfill from Supabase auth.users when that schema is present (Phase A only).
    const hasAuth = await query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'users'`
    );
    if (hasAuth.rows.length) {
      const res = await query(`
        UPDATE public.users u
           SET password_hash = COALESCE(u.password_hash, a.encrypted_password),
               email_confirmed_at = COALESCE(u.email_confirmed_at, a.email_confirmed_at, a.confirmed_at)
          FROM auth.users a
         WHERE a.id = u.id
           AND (u.password_hash IS NULL OR u.email_confirmed_at IS NULL)
      `);
      console.log(`Backfilled password_hash/email_confirmed_at for ${res.rowCount} user(s) from auth.users.`);
    } else {
      console.log('auth.users not present - skipping backfill (post-move DB).');
    }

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
