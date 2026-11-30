-- Users Table
-- Profile, billing, and integration settings live on the accounts table.
-- Only user-scoped fields remain here.
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  role VARCHAR(32) DEFAULT 'user' CHECK (role IN ('super_admin', 'admin', 'account_owner', 'account_admin', 'user')),
  can_use_app BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  timezone VARCHAR(100) DEFAULT 'UTC',
  first_name TEXT,
  last_name TEXT,
  freepbx_settings JSONB,
  account_id UUID,
  site_id UUID
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_account_id ON users(account_id);
CREATE INDEX IF NOT EXISTS idx_users_site_id ON users(site_id);

-- Accounts Table
CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  billing_email VARCHAR(255),
  phone TEXT,
  address_line1 TEXT,
  address_line2 TEXT,
  city TEXT,
  state TEXT,
  postal_code TEXT,
  country TEXT,
  subscription_tier VARCHAR(50) DEFAULT 'free',
  pbx_platform TEXT NOT NULL DEFAULT 'freepbx' CHECK (pbx_platform IN ('freepbx', 'asterisk')),
  stripe_customer_id VARCHAR(255),
  stripe_subscription_id VARCHAR(255),
  billing_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  freepbx_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  twilio_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  openai_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  provision_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  tos_accepted_at TIMESTAMPTZ,
  privacy_accepted_at TIMESTAMPTZ,
  tos_version TEXT,
  privacy_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_accounts_name ON accounts(name);

-- Sites Table
CREATE TABLE IF NOT EXISTS sites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  is_primary BOOLEAN NOT NULL DEFAULT false,
  address_line1 TEXT,
  address_line2 TEXT,
  city TEXT,
  state TEXT,
  postal_code TEXT,
  country TEXT,
  timezone VARCHAR(100) DEFAULT 'UTC',
  emergency_address JSONB NOT NULL DEFAULT '{}'::jsonb,
  caller_id_name TEXT,
  caller_id_number TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(account_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_sites_account_id ON sites(account_id);

-- User Account Memberships
-- Additional account access for tenant users. users.account_id/site_id/role continue to
-- represent the currently selected account context for compatibility.
CREATE TABLE IF NOT EXISTS user_account_memberships (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  site_id UUID REFERENCES sites(id) ON DELETE SET NULL,
  role VARCHAR(32) NOT NULL CHECK (role IN ('account_owner', 'account_admin', 'user')),
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_user_account_memberships_user_id
  ON user_account_memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_user_account_memberships_account_id
  ON user_account_memberships(account_id);
CREATE INDEX IF NOT EXISTS idx_user_account_memberships_site_id
  ON user_account_memberships(site_id);

-- User Portal Invitations
-- Tracks portal onboarding for tenant users without conflating membership access with
-- password setup / invite lifecycle.
CREATE TABLE IF NOT EXISTS user_portal_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  send_count INTEGER NOT NULL DEFAULT 0,
  last_sent_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_portal_invitations_account_id
  ON user_portal_invitations(account_id);
CREATE INDEX IF NOT EXISTS idx_user_portal_invitations_email
  ON user_portal_invitations(email);
CREATE INDEX IF NOT EXISTS idx_user_portal_invitations_last_sent_at
  ON user_portal_invitations(last_sent_at);

-- Site Settings Table (DEPRECATED: integration settings now live on accounts)
CREATE TABLE IF NOT EXISTS site_settings (
  site_id UUID PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  freepbx_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  twilio_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  openai_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  provision_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Permission Tables
CREATE TABLE IF NOT EXISTS permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL UNIQUE,
  description TEXT,
  category TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role VARCHAR(32) NOT NULL,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (role, permission_id)
);

CREATE TABLE IF NOT EXISTS user_permission_overrides (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  granted BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, permission_id)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_users_account_id') THEN
    ALTER TABLE users
      ADD CONSTRAINT fk_users_account_id
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_users_site_id') THEN
    ALTER TABLE users
      ADD CONSTRAINT fk_users_site_id
      FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Google Email Integrations (singleton mailbox connection for Gmail API access)
CREATE TABLE IF NOT EXISTS google_email_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL UNIQUE,
  email_address TEXT NOT NULL,
  refresh_token_encrypted TEXT NOT NULL,
  scopes TEXT NOT NULL DEFAULT '',
  connected_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT google_email_integrations_provider_check CHECK (provider = 'google')
);

CREATE INDEX IF NOT EXISTS idx_google_email_integrations_connected_by_user_id
  ON google_email_integrations(connected_by_user_id);

-- Interactions Table
CREATE TABLE IF NOT EXISTS interactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  site_id UUID REFERENCES sites(id) ON DELETE SET NULL,
  call_sid VARCHAR(255) UNIQUE,
  recording_sid VARCHAR(255),
  caller_number VARCHAR(50),
  caller_name VARCHAR(255),
  transcript TEXT,
  analysis TEXT,
  recording_url TEXT,
  recording_path TEXT,
  recording_deleted_at TIMESTAMPTZ,
  recording_deleted_reason TEXT,
  status VARCHAR(50) DEFAULT 'pending',
  duration INTEGER,
  whisper_requests INTEGER NOT NULL DEFAULT 0,
  whisper_requested_at TIMESTAMPTZ,
  source VARCHAR(50) DEFAULT 'twilio',
  gpt_model TEXT,
  gpt_input_tokens INTEGER,
  gpt_output_tokens INTEGER,
  gpt_total_tokens INTEGER,
  external_id VARCHAR(255),
  external_created_at TIMESTAMPTZ,
  source_metadata JSONB,
  redaction_status VARCHAR(50) DEFAULT 'not_needed',
  redacted BOOLEAN DEFAULT false,
  redacted_segments JSONB,
  redacted_at TIMESTAMPTZ,
  original_backup_path TEXT,
  synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_interactions_user_id ON interactions(user_id);
CREATE INDEX IF NOT EXISTS idx_interactions_account_id ON interactions(account_id);
CREATE INDEX IF NOT EXISTS idx_interactions_site_id ON interactions(site_id);
CREATE INDEX IF NOT EXISTS idx_interactions_created_at ON interactions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_interactions_status ON interactions(status);
CREATE INDEX IF NOT EXISTS idx_interactions_redaction_status ON interactions(redaction_status);
CREATE INDEX IF NOT EXISTS idx_interactions_call_sid ON interactions(call_sid);
CREATE INDEX IF NOT EXISTS idx_interactions_source ON interactions(source);
CREATE UNIQUE INDEX IF NOT EXISTS idx_interactions_source_external ON interactions(source, external_id) WHERE external_id IS NOT NULL;

-- Interaction Metadata Table
CREATE TABLE IF NOT EXISTS interaction_metadata (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id UUID NOT NULL REFERENCES interactions(id) ON DELETE CASCADE UNIQUE,
  summary TEXT,
  sentiment VARCHAR(50),
  action_items JSONB,
  urgent_topics TEXT[],
  booking VARCHAR(20),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interaction_metadata_call_id ON interaction_metadata(call_id);
CREATE INDEX IF NOT EXISTS idx_interaction_metadata_sentiment ON interaction_metadata(sentiment);

-- Voicemail Messages (FreePBX/Asterisk voicemail transcription + analysis)
CREATE TABLE IF NOT EXISTS voicemail_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  site_id UUID REFERENCES sites(id) ON DELETE SET NULL,
  extension_id UUID REFERENCES extensions(id) ON DELETE SET NULL,
  mailbox VARCHAR(50) NOT NULL,
  vm_context TEXT NOT NULL DEFAULT 'default',
  folder TEXT NOT NULL DEFAULT 'INBOX',
  msg_id VARCHAR(20) NOT NULL,
  received_at TIMESTAMPTZ,
  caller_id TEXT,
  duration_seconds INTEGER,
  recording_path TEXT,
  metadata_path TEXT,
  pbx_identity TEXT,
  last_seen_at TIMESTAMPTZ,
  listened_at TIMESTAMPTZ,
  transcript TEXT,
  analysis TEXT,
  status VARCHAR(50) DEFAULT 'pending',
  processed_at TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(account_id, vm_context, mailbox, folder, msg_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_voicemail_messages_account_identity
  ON voicemail_messages(account_id, vm_context, mailbox, pbx_identity)
  WHERE pbx_identity IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_voicemail_messages_account_id
  ON voicemail_messages(account_id);
CREATE INDEX IF NOT EXISTS idx_voicemail_messages_site_id
  ON voicemail_messages(site_id);
CREATE INDEX IF NOT EXISTS idx_voicemail_messages_extension_id
  ON voicemail_messages(extension_id);
CREATE INDEX IF NOT EXISTS idx_voicemail_messages_extension_received
  ON voicemail_messages(extension_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_voicemail_messages_extension_status
  ON voicemail_messages(extension_id, status);

CREATE INDEX IF NOT EXISTS idx_voicemail_messages_extension_last_seen
  ON voicemail_messages(extension_id, last_seen_at DESC);

-- Billing Months (monthly billing snapshots for reporting)
CREATE TABLE IF NOT EXISTS billing_months (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  month DATE NOT NULL,
  base_plan_monthly_charge_usd NUMERIC,
  base_plan_included_audio_hours NUMERIC,
  audio_seconds BIGINT NOT NULL DEFAULT 0,
  audio_minutes NUMERIC NOT NULL DEFAULT 0,
  overage_seconds BIGINT NOT NULL DEFAULT 0,
  overage_minutes NUMERIC NOT NULL DEFAULT 0,
  overage_charge_usd NUMERIC NOT NULL DEFAULT 0,
  total_charge_usd NUMERIC NOT NULL DEFAULT 0,
  is_finalized BOOLEAN NOT NULL DEFAULT false,
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(account_id, month)
);

CREATE INDEX IF NOT EXISTS idx_billing_months_account_id ON billing_months(account_id);
CREATE INDEX IF NOT EXISTS idx_billing_months_user_month ON billing_months(user_id, month DESC);

-- System Metrics Samples (for System Monitor history charts)
CREATE TABLE IF NOT EXISTS system_metrics_samples (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cpu_percent NUMERIC NOT NULL,
  memory_percent NUMERIC NOT NULL,
  disk_percent NUMERIC NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_system_metrics_samples_recorded_at
  ON system_metrics_samples(recorded_at DESC);

-- System Health Snapshots (one row per account, upserted by health check job)
CREATE TABLE IF NOT EXISTS system_health_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  check_type TEXT NOT NULL DEFAULT 'combined',
  data JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'ok',
  error_message TEXT,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(account_id, check_type)
);
CREATE INDEX IF NOT EXISTS idx_health_snapshots_account ON system_health_snapshots(account_id);

-- Numbers (local DID inventory only; FreePBX remains source of truth for route data)
CREATE TABLE IF NOT EXISTS numbers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  site_id UUID REFERENCES sites(id) ON DELETE SET NULL,
  number TEXT NOT NULL,
  normalized_number TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'additional' CHECK (type IN ('primary', 'additional')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_numbers_account_normalized
  ON numbers(account_id, normalized_number);
CREATE INDEX IF NOT EXISTS idx_numbers_account_id ON numbers(account_id);
CREATE INDEX IF NOT EXISTS idx_numbers_site_id ON numbers(site_id);

-- User-Extension Assignments (one optional account member per extension;
-- a member can still have multiple extensions)
CREATE TABLE IF NOT EXISTS user_extensions (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  extension_id UUID NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, extension_id)
);

CREATE INDEX IF NOT EXISTS idx_user_extensions_extension ON user_extensions(extension_id);
CREATE INDEX IF NOT EXISTS idx_user_extensions_user ON user_extensions(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_extensions_one_user_per_extension ON user_extensions(extension_id);

-- Row-Level Security (for Supabase)
-- Uncomment these if using Supabase

-- ALTER TABLE interactions ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE interaction_metadata ENABLE ROW LEVEL SECURITY;

-- CREATE POLICY "Users can view own interactions"
--   ON interactions FOR SELECT
--   USING (auth.uid() = user_id);

-- CREATE POLICY "Users can insert own interactions"
--   ON interactions FOR INSERT
--   WITH CHECK (auth.uid() = user_id);

-- CREATE POLICY "Users can update own interactions"
--   ON interactions FOR UPDATE
--   USING (auth.uid() = user_id);

-- CREATE POLICY "Users can delete own interactions"
--   ON interactions FOR DELETE
--   USING (auth.uid() = user_id);

-- CREATE POLICY "Users can view own interaction metadata"
--   ON interaction_metadata FOR SELECT
--   USING (
--     EXISTS (
--       SELECT 1 FROM interactions
--       WHERE interactions.id = interaction_metadata.call_id
--       AND interactions.user_id = auth.uid()
--     )
--   );

-- CREATE POLICY "Users can insert own interaction metadata"
--   ON interaction_metadata FOR INSERT
--   WITH CHECK (
--     EXISTS (
--       SELECT 1 FROM interactions
--       WHERE interactions.id = interaction_metadata.call_id
--       AND interactions.user_id = auth.uid()
--     )
--   );

