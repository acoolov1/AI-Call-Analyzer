BEGIN;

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

INSERT INTO permissions (key, description, category) VALUES
  ('email_integration.view', 'View email integration', 'admin'),
  ('email_integration.edit', 'Manage email integration', 'admin')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  category = EXCLUDED.category;

INSERT INTO role_permissions (role, permission_id)
SELECT 'super_admin', id
FROM permissions
WHERE key IN ('email_integration.view', 'email_integration.edit')
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT 'admin', id
FROM permissions
WHERE key IN ('email_integration.view', 'email_integration.edit')
ON CONFLICT (role, permission_id) DO NOTHING;

COMMIT;
