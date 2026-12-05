-- Asterisk Integration - Phase 2: Extensions (Step 3) — Multi-device per extension
-- Runs against the SEPARATE local PostgreSQL database (wisecall_asterisk).
--
-- The a standard PBX model: one extension (the number) owns one OR MORE devices (PJSIP
-- endpoints) that ring together. The schema already supports this (devices
-- has a NON-unique extension_id FK; sip_username is unique per tenant). This migration
-- adds the two device attributes a standard PBX exposes per device that we did not yet model:
--
--   label -> a standard PBX device "Description" (e.g. "Desk phone", "Webphone").
--   ring  -> a standard PBX "Ring Device" toggle. When false, the device registers but is NOT
--            included in the extension's ring fan-out (Dial).
--
-- A browser WebRTC phone must be its OWN device (WSS transport) separate from a desk
-- device (UDP/TLS), because all contacts under one PJSIP endpoint share one transport.
-- The webphone device uses the deterministic sip_username "<tag>-<ext>-wp".

BEGIN;

ALTER TABLE devices
  ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ring  BOOLEAN NOT NULL DEFAULT true;

COMMIT;
