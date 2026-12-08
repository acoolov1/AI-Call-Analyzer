-- An account has at most one owner. Changing owners goes through transfer ownership.

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_account_memberships_owner
  ON core.user_account_memberships (account_id)
  WHERE role = 'account_owner';
