-- Move integration settings (FreePBX, Twilio, OpenAI, provisioning) from
-- site_settings (site-scoped) to accounts (account-scoped).
-- A business uses one PBX / one set of credentials per account, not per site.

-- Step 1: Add JSONB columns to accounts
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS freepbx_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS twilio_settings  JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS openai_settings  JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS provision_settings JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Step 2: Backfill from each account's primary site
UPDATE accounts a
SET freepbx_settings   = COALESCE(ss.freepbx_settings, '{}'::jsonb),
    twilio_settings    = COALESCE(ss.twilio_settings, '{}'::jsonb),
    openai_settings    = COALESCE(ss.openai_settings, '{}'::jsonb),
    provision_settings = COALESCE(ss.provision_settings, '{}'::jsonb),
    updated_at         = NOW()
FROM sites s
JOIN site_settings ss ON ss.site_id = s.id
WHERE s.account_id = a.id
  AND s.is_primary = true;

-- site_settings table is left intact for rollback safety but is no longer read or written.
