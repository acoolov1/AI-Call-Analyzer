-- users no longer mirror an "active" account: the account is chosen per request and checked
-- against user_account_memberships, which also carries the role, site, status and app access.
-- Apply after membership-status-and-platform-role.sql and after the code that stopped
-- reading these columns is deployed.

ALTER TABLE core.users
  DROP COLUMN IF EXISTS account_id,
  DROP COLUMN IF EXISTS site_id,
  DROP COLUMN IF EXISTS can_use_app,
  DROP COLUMN IF EXISTS role;
