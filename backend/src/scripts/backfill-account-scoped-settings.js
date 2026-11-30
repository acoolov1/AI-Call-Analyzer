import dotenv from 'dotenv';
import { getPool, query } from '../config/database.js';
import { User } from '../core/models/User.js';
import { AccountSettings } from '../core/models/AccountSettings.js';

dotenv.config();

async function main() {
  getPool();
  const accountsResult = await query(
    `
    SELECT
      a.id AS account_id,
      owner.id AS user_id
    FROM accounts a
    JOIN LATERAL (
      SELECT u.id
      FROM users u
      WHERE u.account_id = a.id
        AND u.role IN ('account_owner', 'account_admin', 'user')
      ORDER BY
        CASE u.role
          WHEN 'account_owner' THEN 0
          WHEN 'account_admin' THEN 1
          ELSE 2
        END,
        u.updated_at DESC,
        u.created_at ASC
      LIMIT 1
    ) owner ON TRUE
    ORDER BY a.created_at ASC
    `
  );

  let freepbxBackfilled = 0;
  for (const row of accountsResult.rows) {
    const settings = await User.getFreePbxSettingsRaw(row.user_id);
    if (settings && typeof settings === 'object' && Object.keys(settings).length > 0) {
      await AccountSettings.upsert(row.account_id, { freepbxSettings: settings });
      freepbxBackfilled += 1;
    }
  }

  const billingResult = await query(
    `
    UPDATE billing_months bm
    SET account_id = u.account_id,
        updated_at = NOW()
    FROM users u
    WHERE bm.user_id = u.id
      AND u.account_id IS NOT NULL
      AND (bm.account_id IS NULL OR bm.account_id <> u.account_id)
    `
  );

  console.log(JSON.stringify({
    ok: true,
    accountsScanned: accountsResult.rowCount || 0,
    freepbxBackfilled,
    billingRowsUpdated: billingResult.rowCount || 0,
  }));
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
