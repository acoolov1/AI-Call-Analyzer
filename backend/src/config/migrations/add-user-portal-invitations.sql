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
