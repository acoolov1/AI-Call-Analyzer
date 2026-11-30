-- Migration: Add pbx_platform to accounts
-- Distinguishes a FreePBX account (default, existing per-instance behavior) from a
-- Wisecall Asterisk account (served by a tenant in the local wisecall_asterisk DB).
-- Account identity stays in Supabase; this column travels with the accounts table if/when
-- core data is later moved local.

ALTER TABLE accounts
ADD COLUMN IF NOT EXISTS pbx_platform text NOT NULL DEFAULT 'freepbx';

-- Constrain to the known values (idempotent).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'accounts_pbx_platform_check'
  ) THEN
    ALTER TABLE accounts
      ADD CONSTRAINT accounts_pbx_platform_check CHECK (pbx_platform IN ('freepbx', 'asterisk'));
  END IF;
END$$;

COMMENT ON COLUMN accounts.pbx_platform IS 'PBX backend: freepbx (default) or asterisk (local wisecall_asterisk tenant).';

-- Backfill: the existing Asterisk test account already has a local tenant (t1003).
-- Every other existing account keeps the DEFAULT 'freepbx' automatically.
UPDATE accounts SET pbx_platform = 'asterisk'
WHERE id = '8e57a562-8b73-4870-8345-5171b96f813b';
