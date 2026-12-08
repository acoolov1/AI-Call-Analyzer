-- Asterisk Integration: servers that take new self-service sign-ups
--
-- A sign-up's tenant is placed on the least-loaded online server with this flag set. When no
-- flagged server has room, the account is still created and shows "No tenant" in the console.
--
-- Idempotent (re-run safe): guarded with IF NOT EXISTS.

BEGIN;

ALTER TABLE servers ADD COLUMN IF NOT EXISTS accepts_signups BOOLEAN NOT NULL DEFAULT false;

COMMIT;
