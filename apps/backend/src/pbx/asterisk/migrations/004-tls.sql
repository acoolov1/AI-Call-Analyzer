-- 004-tls.sql
-- Per-server TLS certificate state for the one-button Let's Encrypt issuer.
--
-- A server gets a real LE cert issued over HTTP-01 for a single node FQDN
-- (e.g. node1.pbx.wisecall.co) that resolves to the box. The cert is installed into
-- the box's shared Asterisk key paths so ARI (and WSS/TLS-SIP) are served over trusted
-- TLS. These columns track the issued name, status and expiry so the UI can show it.

ALTER TABLE servers
  ADD COLUMN IF NOT EXISTS tls_fqdn        TEXT,
  ADD COLUMN IF NOT EXISTS tls_status      TEXT NOT NULL DEFAULT 'none', -- none | active | error
  ADD COLUMN IF NOT EXISTS tls_issued_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tls_expires_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tls_last_error  TEXT;
