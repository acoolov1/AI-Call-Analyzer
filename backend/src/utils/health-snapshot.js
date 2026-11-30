import { query } from '../config/database.js';

/**
 * Full replace of the snapshot data (used by the 5-min job which gathers everything at once).
 */
export async function upsertSnapshot(accountId, data, status, errorMessage) {
  await query(
    `INSERT INTO system_health_snapshots (account_id, check_type, data, status, error_message, checked_at)
     VALUES ($1, 'combined', $2::jsonb, $3, $4, NOW())
     ON CONFLICT (account_id, check_type)
     DO UPDATE SET data = $2::jsonb, status = $3, error_message = $4, checked_at = NOW()`,
    [accountId, JSON.stringify(data || {}), status, errorMessage || null]
  );
}

/**
 * Merge partial data into the existing snapshot (used by manual page-load endpoints
 * where system info and firewall info arrive separately).
 */
export async function mergeSnapshot(accountId, partialData) {
  await query(
    `INSERT INTO system_health_snapshots (account_id, check_type, data, status, error_message, checked_at)
     VALUES ($1, 'combined', $2::jsonb, 'ok', NULL, NOW())
     ON CONFLICT (account_id, check_type)
     DO UPDATE SET data = system_health_snapshots.data || $2::jsonb,
                   status = 'ok',
                   error_message = NULL,
                   checked_at = NOW()`,
    [accountId, JSON.stringify(partialData)]
  );
}
