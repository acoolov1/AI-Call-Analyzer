/**
 * One-shot backfill: recompute external_created_at / created_at for FreePBX CDR
 * interactions whose PBX wall-clock calldate falls on 2026-05-11.
 *
 * Why: the FreePBX settings UI patch builder used to drop `pbx_timezone` from
 * the saved JSONB on every save, which intermittently caused the CDR sync to
 * fall back to the account owner's user timezone when stamping
 * external_created_at. That left a small set of rows with permanently shifted
 * UTC values. The patch builder is now fixed; this script repairs the rows.
 *
 * Strategy (idempotent, surgical):
 *   1. Find CDR interactions where source_metadata->>'calldate' starts with '2026-05-11 '.
 *   2. For each row, look up the account's pbx_timezone from account_settings.freepbx_settings
 *      (falling back to 'UTC').
 *   3. Recompute the correct UTC instant from the wall-clock calldate.
 *   4. If it differs from the stored external_created_at, update both
 *      external_created_at and created_at to the corrected value.
 *
 * Run with: npm --prefix backend run backfill-cdr-timestamps-may11
 */

import { getPool, query, closePool } from '../config/database.js';
import { FreePbxCdrService } from '../pbx/freepbx/services/freepbx-cdr.service.js';
import { logger } from '../utils/logger.js';

const TARGET_DATE_PREFIX = '2026-05-11 ';
const DRIFT_TOLERANCE_MS = 1000;

async function run() {
  console.log('🔄 Starting May 11 CDR timestamp backfill...');

  getPool();
  await new Promise((resolve) => setTimeout(resolve, 250));

  const accountTzCache = new Map();
  const getAccountPbxTimezone = async (accountId) => {
    if (!accountId) return 'UTC';
    if (accountTzCache.has(accountId)) return accountTzCache.get(accountId);
    const r = await query(
      `SELECT (freepbx_settings->>'pbx_timezone') AS pbx_timezone
       FROM accounts
       WHERE id = $1
       LIMIT 1`,
      [accountId]
    );
    const tz = (r.rows[0]?.pbx_timezone || '').trim() || 'UTC';
    accountTzCache.set(accountId, tz);
    return tz;
  };

  const candidates = await query(
    `SELECT
       id,
       account_id,
       source_metadata->>'calldate' AS calldate,
       external_created_at,
       created_at
     FROM interactions
     WHERE source = 'freepbx-cdr'
       AND source_metadata->>'calldate' LIKE $1
     ORDER BY created_at ASC`,
    [`${TARGET_DATE_PREFIX}%`]
  );

  console.log(`📋 Found ${candidates.rows.length} candidate interactions for ${TARGET_DATE_PREFIX.trim()}`);

  let updated = 0;
  let skippedAlreadyCorrect = 0;
  let skippedNoCalldate = 0;

  for (const row of candidates.rows) {
    const { id, account_id: accountId, calldate, external_created_at } = row;

    if (!calldate) {
      skippedNoCalldate += 1;
      continue;
    }

    const tz = await getAccountPbxTimezone(accountId);

    let expectedIso;
    try {
      expectedIso = FreePbxCdrService.localDatetimeToUtc(calldate, tz);
    } catch (err) {
      console.error(`⚠️  Failed to convert calldate "${calldate}" with tz "${tz}" for ${id}: ${err.message}`);
      continue;
    }

    const expectedMs = Date.parse(expectedIso);
    const currentMs = external_created_at ? new Date(external_created_at).getTime() : NaN;

    if (Number.isFinite(currentMs) && Math.abs(expectedMs - currentMs) <= DRIFT_TOLERANCE_MS) {
      skippedAlreadyCorrect += 1;
      continue;
    }

    await query(
      `UPDATE interactions
       SET external_created_at = $1::timestamptz,
           created_at = $1::timestamptz,
           updated_at = NOW()
       WHERE id = $2`,
      [expectedIso, id]
    );

    console.log(
      `✏️  ${id}  calldate="${calldate}"  tz=${tz}  before=${external_created_at?.toISOString?.() || external_created_at}  after=${expectedIso}`
    );
    updated += 1;
  }

  console.log(
    `✅ Backfill complete. updated=${updated} alreadyCorrect=${skippedAlreadyCorrect} noCalldate=${skippedNoCalldate}`
  );

  await closePool();
  process.exit(0);
}

run().catch(async (error) => {
  console.error('❌ Backfill failed:', error);
  logger.error({ error: error.message }, 'CDR timestamp backfill failed');
  await closePool();
  process.exit(1);
});
