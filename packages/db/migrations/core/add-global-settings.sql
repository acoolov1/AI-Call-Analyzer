-- Single-row, instance-wide settings store.
--
-- The Asterisk side uses GLOBAL phone-provisioning settings (one config for the whole
-- instance) instead of the per-account provision_settings used previously. The deprecated
-- site_settings table can't hold a global row (its PK is a FK to sites), so this dedicated
-- single-row table owns the global config. Secrets inside provision_settings
-- (auth_password, default_web_password) are encrypted at rest by the model layer.

CREATE TABLE IF NOT EXISTS global_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  provision_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed the singleton row so reads/writes always have a target.
INSERT INTO global_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;
