-- Drop columns from users that now live on the accounts table.
-- freepbx_settings is kept because it stores user-scoped fields
-- (voicemail sync, calls_sync_enabled, integration_date, etc.)

ALTER TABLE users
  DROP COLUMN IF EXISTS hashed_password,
  DROP COLUMN IF EXISTS subscription_tier,
  DROP COLUMN IF EXISTS stripe_customer_id,
  DROP COLUMN IF EXISTS stripe_subscription_id,
  DROP COLUMN IF EXISTS company_name,
  DROP COLUMN IF EXISTS phone,
  DROP COLUMN IF EXISTS address_line1,
  DROP COLUMN IF EXISTS address_line2,
  DROP COLUMN IF EXISTS city,
  DROP COLUMN IF EXISTS state,
  DROP COLUMN IF EXISTS postal_code,
  DROP COLUMN IF EXISTS country,
  DROP COLUMN IF EXISTS tos_accepted_at,
  DROP COLUMN IF EXISTS privacy_accepted_at,
  DROP COLUMN IF EXISTS tos_version,
  DROP COLUMN IF EXISTS privacy_version,
  DROP COLUMN IF EXISTS twilio_settings,
  DROP COLUMN IF EXISTS openai_settings,
  DROP COLUMN IF EXISTS billing_settings,
  DROP COLUMN IF EXISTS provision_settings;
