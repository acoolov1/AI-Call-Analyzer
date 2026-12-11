-- Drops the columns replaced by 019: numbers are tenant-scoped E.164 values and caller IDs
-- are references to them. Run only after the code that no longer reads these is deployed.

BEGIN;

DROP INDEX IF EXISTS asterisk.idx_numbers_account_normalized;
DROP INDEX IF EXISTS asterisk.idx_numbers_account_id;

ALTER TABLE asterisk.numbers
  DROP COLUMN IF EXISTS account_id,
  DROP COLUMN IF EXISTS normalized_number;

ALTER TABLE asterisk.extensions DROP COLUMN IF EXISTS outbound_cid;
ALTER TABLE asterisk.outbound_routes DROP COLUMN IF EXISTS outbound_cid;

COMMIT;
