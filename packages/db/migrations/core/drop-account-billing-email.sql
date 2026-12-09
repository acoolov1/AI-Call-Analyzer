-- Accounts no longer have a separate billing email. It came from the old WiseCall and nothing
-- reads it; contact addresses are the account users' own emails.

ALTER TABLE core.accounts DROP COLUMN IF EXISTS billing_email;
