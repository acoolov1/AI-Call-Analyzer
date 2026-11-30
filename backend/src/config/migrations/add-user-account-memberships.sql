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
