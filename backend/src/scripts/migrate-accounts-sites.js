import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { query, getPool, closePool } from '../config/database.js';
import { logger } from '../utils/logger.js';
import { Account } from '../core/models/Account.js';
import { Site } from '../core/models/Site.js';
import { SiteSettings } from '../core/models/SiteSettings.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SUPER_ADMIN_EMAIL = 'edakulov@gmail.com';
const CONNEX_OWNER_EMAIL = 'support@connex.net';

function safeJson(value) {
  return value && typeof value === 'object' ? value : {};
}

async function applySchemaMigration() {
  const sqlPath = path.join(__dirname, '../config/migrations/add-accounts-sites-tenancy.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  await query(sql);
}

async function ensureAccountByName(userRow) {
  const companyName = String(userRow.company_name || '').trim() || String(userRow.email || '').split('@')[0];
  const existing = await query(
    'SELECT * FROM accounts WHERE LOWER(name) = LOWER($1) LIMIT 1',
    [companyName]
  );
  if (existing.rows.length) {
    const account = Account.mapRow(existing.rows[0]);
    await Account.update(account.id, {
      name: companyName,
      billingEmail: userRow.email || null,
      phone: userRow.phone || null,
      addressLine1: userRow.address_line1 || null,
      addressLine2: userRow.address_line2 || null,
      city: userRow.city || null,
      state: userRow.state || null,
      postalCode: userRow.postal_code || null,
      country: userRow.country || null,
      subscriptionTier: userRow.subscription_tier || 'free',
      stripeCustomerId: userRow.stripe_customer_id || null,
      stripeSubscriptionId: userRow.stripe_subscription_id || null,
      billingSettings: safeJson(userRow.billing_settings),
      tosAcceptedAt: userRow.tos_accepted_at || null,
      privacyAcceptedAt: userRow.privacy_accepted_at || null,
      tosVersion: userRow.tos_version || null,
      privacyVersion: userRow.privacy_version || null,
    });
    return account;
  }

  return await Account.create({
    name: companyName,
    billingEmail: userRow.email || null,
    phone: userRow.phone || null,
    addressLine1: userRow.address_line1 || null,
    addressLine2: userRow.address_line2 || null,
    city: userRow.city || null,
    state: userRow.state || null,
    postalCode: userRow.postal_code || null,
    country: userRow.country || null,
    subscriptionTier: userRow.subscription_tier || 'free',
    stripeCustomerId: userRow.stripe_customer_id || null,
    stripeSubscriptionId: userRow.stripe_subscription_id || null,
    billingSettings: safeJson(userRow.billing_settings),
    tosAcceptedAt: userRow.tos_accepted_at || null,
    privacyAcceptedAt: userRow.privacy_accepted_at || null,
    tosVersion: userRow.tos_version || null,
    privacyVersion: userRow.privacy_version || null,
  });
}

async function ensurePrimarySite(account, userRow) {
  const existing = await Site.findPrimaryByAccountId(account.id);
  if (existing) {
    await Site.update(existing.id, {
      name: existing.name || 'Main',
      isPrimary: true,
      addressLine1: userRow.address_line1 || null,
      addressLine2: userRow.address_line2 || null,
      city: userRow.city || null,
      state: userRow.state || null,
      postalCode: userRow.postal_code || null,
      country: userRow.country || null,
      timezone: userRow.timezone || 'UTC',
    });
    return existing;
  }

  return await Site.create({
    accountId: account.id,
    name: 'Main',
    isPrimary: true,
    addressLine1: userRow.address_line1 || null,
    addressLine2: userRow.address_line2 || null,
    city: userRow.city || null,
    state: userRow.state || null,
    postalCode: userRow.postal_code || null,
    country: userRow.country || null,
    timezone: userRow.timezone || 'UTC',
  });
}

async function assignUserToTenant(userId, { accountId, siteId, role }) {
  await query(
    `UPDATE users
     SET account_id = $1,
         site_id = $2,
         role = $3,
         can_use_app = true,
         updated_at = NOW()
     WHERE id = $4`,
    [accountId, siteId, role, userId]
  );
}

async function seedRolePermissions() {
  const keysByRole = {
    super_admin: ['use_app', 'manage_platform', 'manage_account', 'manage_site'],
    admin: ['use_app', 'manage_platform'],
    account_owner: ['use_app', 'manage_account', 'manage_site'],
    account_admin: ['use_app', 'manage_account', 'manage_site'],
    user: ['use_app'],
  };

  for (const [role, keys] of Object.entries(keysByRole)) {
    for (const key of keys) {
      await query(
        `INSERT INTO role_permissions (role, permission_id)
         SELECT $1, id
         FROM permissions
         WHERE key = $2
         ON CONFLICT (role, permission_id) DO NOTHING`,
        [role, key]
      );
    }
  }
}

async function moveConnexTenantData(superAdminId, supportId, accountId, siteId) {
  await query(
    `INSERT INTO extensions (
       user_id, account_id, site_id, ext_number, name, outbound_cid, tech, dial, vm_enabled, sip_secret, last_seen_at, created_at, updated_at
     )
     SELECT
       $1, $2, $3, ext_number, name, outbound_cid, tech, dial, vm_enabled, sip_secret, last_seen_at, created_at, NOW()
     FROM extensions
     WHERE user_id = $4
     ON CONFLICT (user_id, ext_number) DO UPDATE SET
       account_id = EXCLUDED.account_id,
       site_id = EXCLUDED.site_id,
       name = EXCLUDED.name,
       outbound_cid = EXCLUDED.outbound_cid,
       tech = EXCLUDED.tech,
       dial = EXCLUDED.dial,
       vm_enabled = EXCLUDED.vm_enabled,
       sip_secret = EXCLUDED.sip_secret,
       last_seen_at = EXCLUDED.last_seen_at,
       updated_at = NOW()`,
    [supportId, accountId, siteId, superAdminId]
  );

  await query(
    `UPDATE device_extensions
     SET user_id = $1,
         account_id = $2,
         updated_at = NOW()
     WHERE user_id = $3`,
    [supportId, accountId, superAdminId]
  );

  await query(
    `DELETE FROM extensions
     WHERE user_id = $1`,
    [superAdminId]
  );

  const updates = [
    ['calls', 'user_id'],
    ['devices', 'user_id'],
    ['device_provision_logs', 'user_id'],
    ['voicemail_messages', 'user_id'],
  ];

  for (const [table, column] of updates) {
    await query(
      `UPDATE ${table}
       SET ${column} = $1
       WHERE ${column} = $2`,
      [supportId, superAdminId]
    );
  }

  await query(
    `INSERT INTO billing_months (
       user_id, account_id, month,
       base_plan_monthly_charge_usd, base_plan_included_audio_hours,
       audio_seconds, audio_minutes, overage_seconds, overage_minutes, overage_charge_usd,
       total_charge_usd, is_finalized, calculated_at, created_at, updated_at
     )
     SELECT
       $1, $2, month,
       base_plan_monthly_charge_usd, base_plan_included_audio_hours,
       audio_seconds, audio_minutes, overage_seconds, overage_minutes, overage_charge_usd,
       total_charge_usd, is_finalized, calculated_at, created_at, NOW()
     FROM billing_months
     WHERE user_id = $3
     ON CONFLICT (user_id, month) DO UPDATE SET
       account_id = EXCLUDED.account_id,
       base_plan_monthly_charge_usd = EXCLUDED.base_plan_monthly_charge_usd,
       base_plan_included_audio_hours = EXCLUDED.base_plan_included_audio_hours,
       audio_seconds = EXCLUDED.audio_seconds,
       audio_minutes = EXCLUDED.audio_minutes,
       overage_seconds = EXCLUDED.overage_seconds,
       overage_minutes = EXCLUDED.overage_minutes,
       overage_charge_usd = EXCLUDED.overage_charge_usd,
       total_charge_usd = EXCLUDED.total_charge_usd,
       is_finalized = EXCLUDED.is_finalized,
       calculated_at = EXCLUDED.calculated_at,
       updated_at = NOW()`,
    [supportId, accountId, superAdminId]
  );
  await query('DELETE FROM billing_months WHERE user_id = $1', [superAdminId]);

  await query(
    `INSERT INTO freepbx_extension_directory (user_id, extensions, updated_at)
     SELECT $1, extensions, NOW()
     FROM freepbx_extension_directory
     WHERE user_id = $2
     ON CONFLICT (user_id) DO UPDATE SET
       extensions = EXCLUDED.extensions,
       updated_at = NOW()`,
    [supportId, superAdminId]
  );
  await query('DELETE FROM freepbx_extension_directory WHERE user_id = $1', [superAdminId]);

  await query(
    `UPDATE calls
     SET account_id = $1, site_id = $2
     WHERE user_id = $3`,
    [accountId, siteId, supportId]
  );
  await query(
    `UPDATE extensions
     SET account_id = $1, site_id = $2
     WHERE user_id = $3`,
    [accountId, siteId, supportId]
  );
  await query(
    `UPDATE devices
     SET account_id = $1, site_id = $2
     WHERE user_id = $3`,
    [accountId, siteId, supportId]
  );
  await query(
    `UPDATE voicemail_messages
     SET account_id = $1, site_id = $2
     WHERE user_id = $3`,
    [accountId, siteId, supportId]
  );
  await query(
    `UPDATE billing_months
     SET account_id = $1
     WHERE user_id = $2`,
    [accountId, supportId]
  );
  await query(
    `UPDATE device_extensions
     SET account_id = $1
     WHERE user_id = $2`,
    [accountId, supportId]
  );
  await query(
    `UPDATE device_provision_logs
     SET account_id = $1
     WHERE user_id = $2`,
    [accountId, supportId]
  );
}

async function backfillTenantKeys() {
  await query(
    `UPDATE calls c
     SET account_id = u.account_id,
         site_id = u.site_id
     FROM users u
     WHERE c.user_id = u.id
       AND (c.account_id IS DISTINCT FROM u.account_id OR c.site_id IS DISTINCT FROM u.site_id)`
  );
  await query(
    `UPDATE extensions e
     SET account_id = u.account_id,
         site_id = u.site_id
     FROM users u
     WHERE e.user_id = u.id
       AND (e.account_id IS DISTINCT FROM u.account_id OR e.site_id IS DISTINCT FROM u.site_id)`
  );
  await query(
    `UPDATE devices d
     SET account_id = u.account_id,
         site_id = u.site_id
     FROM users u
     WHERE d.user_id = u.id
       AND (d.account_id IS DISTINCT FROM u.account_id OR d.site_id IS DISTINCT FROM u.site_id)`
  );
  await query(
    `UPDATE voicemail_messages vm
     SET account_id = u.account_id,
         site_id = u.site_id
     FROM users u
     WHERE vm.user_id = u.id
       AND (vm.account_id IS DISTINCT FROM u.account_id OR vm.site_id IS DISTINCT FROM u.site_id)`
  );
  await query(
    `UPDATE billing_months bm
     SET account_id = u.account_id
     FROM users u
     WHERE bm.user_id = u.id
       AND bm.account_id IS DISTINCT FROM u.account_id`
  );
  await query(
    `UPDATE device_extensions de
     SET account_id = u.account_id
     FROM users u
     WHERE de.user_id = u.id
       AND de.account_id IS DISTINCT FROM u.account_id`
  );
  await query(
    `UPDATE device_provision_logs dpl
     SET account_id = u.account_id
     FROM users u
     WHERE dpl.user_id = u.id
       AND dpl.account_id IS DISTINCT FROM u.account_id`
  );
}

async function run() {
  getPool();
  await applySchemaMigration();
  await seedRolePermissions();

  const usersRes = await query(
    `SELECT *
     FROM users
     ORDER BY created_at ASC`
  );
  const users = usersRes.rows;

  const superAdmin = users.find((row) => row.email === SUPER_ADMIN_EMAIL);
  const connexOwner = users.find((row) => row.email === CONNEX_OWNER_EMAIL);

  if (!superAdmin) {
    throw new Error(`Could not find super admin user ${SUPER_ADMIN_EMAIL}`);
  }
  if (!connexOwner) {
    throw new Error(`Could not find Connex owner user ${CONNEX_OWNER_EMAIL}`);
  }

  for (const user of users) {
    if (user.email === SUPER_ADMIN_EMAIL) {
      await query(
        `UPDATE users
         SET role = 'super_admin',
             account_id = NULL,
             site_id = NULL,
             freepbx_settings = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [user.id]
      );
      continue;
    }

    if (user.role === 'admin') {
      await query(
        `UPDATE users
         SET account_id = NULL,
             site_id = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [user.id]
      );
      continue;
    }

    const tenantSource =
      user.email === CONNEX_OWNER_EMAIL && user.freepbx_settings && Object.keys(user.freepbx_settings).length > 1
        ? user
        : (user.email === CONNEX_OWNER_EMAIL ? superAdmin : user);
    const account = await ensureAccountByName(user);
    const site = await ensurePrimarySite(account, user);

    await SiteSettings.upsert(site.id, {
      freepbxSettings: safeJson(tenantSource.freepbx_settings),
      twilioSettings: safeJson(tenantSource.twilio_settings),
      openaiSettings: safeJson(tenantSource.openai_settings),
      provisionSettings: safeJson(tenantSource.provision_settings),
    });

    await assignUserToTenant(user.id, {
      accountId: account.id,
      siteId: site.id,
      role: 'account_owner',
    });
  }

  const refreshedSupport = await query('SELECT id, account_id, site_id FROM users WHERE email = $1 LIMIT 1', [CONNEX_OWNER_EMAIL]);
  const supportRow = refreshedSupport.rows[0];
  await moveConnexTenantData(superAdmin.id, supportRow.id, supportRow.account_id, supportRow.site_id);
  await backfillTenantKeys();

  logger.info('Account/site migration completed successfully');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run()
    .then(async () => {
      await closePool();
      process.exit(0);
    })
    .catch(async (error) => {
      logger.error({ error: error.message, stack: error.stack }, 'Account/site migration failed');
      await closePool();
      process.exit(1);
    });
}

export { run as migrateAccountsSites };

