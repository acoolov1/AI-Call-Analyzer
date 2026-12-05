-- Asterisk Integration - Phase 2: Extensions (Step 2) — Voicemail
-- Runs against the SEPARATE local PostgreSQL database (wisecall_asterisk).
--
-- Adds the voicemail PIN to extensions. The PIN lands in the generated voicemail.conf
-- in plaintext regardless (that is how Asterisk app_voicemail reads it), so there is no
-- security benefit to encrypting it at rest; stored plaintext as is conventional.
--
-- Voicemail is multi-tenant isolated via a per-tenant context "<tag>-vm" (e.g. t1003-vm)
-- generated into each tenant's voicemail.conf, so mailbox 500 in one tenant never
-- collides with mailbox 500 in another.

BEGIN;

ALTER TABLE extensions
  ADD COLUMN IF NOT EXISTS voicemail_pin TEXT;

COMMIT;
