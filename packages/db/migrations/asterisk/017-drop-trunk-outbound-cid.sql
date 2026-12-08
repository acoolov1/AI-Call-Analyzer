-- Asterisk Integration: drop the unused trunk outbound caller ID
--
-- No generator ever applied it. Outbound caller ID comes from the extension, falling back to
-- the outbound route.
--
-- Idempotent (re-run safe): guarded with IF EXISTS.

BEGIN;

ALTER TABLE trunks DROP COLUMN IF EXISTS outbound_cid;

COMMIT;
