-- Asterisk Integration - enforce asterisk.tenants.account_id -> core.accounts(id).
--
-- Background: migration 001 created account_id as a LOGICAL reference with no FK, because
-- the Asterisk data used to live in a SEPARATE database (wisecall_asterisk) from the
-- Supabase-backed core. After the Phase C consolidation, core + asterisk live in the SAME
-- `wisecall` database (schemas core / asterisk), so we can and should enforce the link at
-- the DB level — closing the gap where the FreePBX tables had FKs but asterisk.tenants did
-- not (an account delete could orphan a tenant row + leave it live on the box).
--
-- ON DELETE RESTRICT (not CASCADE): deleting a core account must NOT silently drop a tenant
-- mapping while the tenant is still provisioned on its Asterisk box. The application
-- (AccountLifecycleService.deleteAccount) deprovisions the tenant — on-box teardown + local
-- row removal — BEFORE deleting the account row, so by the time the account is removed there
-- is no referencing tenant and RESTRICT passes. If a mapping somehow still exists, RESTRICT
-- blocks the delete rather than orphaning a live tenant.
--
-- Idempotent + safe to re-run (the runner re-applies every file each time): only adds the
-- constraint when it isn't already present.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'tenants_account_id_fkey'
       AND conrelid = 'asterisk.tenants'::regclass
  ) THEN
    ALTER TABLE asterisk.tenants
      ADD CONSTRAINT tenants_account_id_fkey
      FOREIGN KEY (account_id) REFERENCES core.accounts(id) ON DELETE RESTRICT;
  END IF;
END$$;
