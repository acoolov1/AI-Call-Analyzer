-- Per-extension webphone (WebRTC softphone) provisioning state.
-- WiseCall-managed (never synced from FreePBX). When an extension has the webphone enabled,
-- a dedicated WebRTC extension (ext_number + "0") is provisioned on the PBX and paired with
-- this desk extension. The columns below track that provisioning so it can be kept in sync
-- and cleanly torn down.
--
--   webphone_enabled            whether the webphone is enabled for this desk extension
--   webphone_webrtc_ext         the derived WebRTC extension number on the PBX (e.g. 2010)
--   webphone_sip_secret         the WebRTC extension's SIP auth password (encrypted at rest)
--   webphone_status             provisioned | deprovisioned | error
--   webphone_provisioned_at     when it was last provisioned
--   webphone_pair_prev_followme JSON snapshot of the desk ext's original Follow-Me, so the
--                               pairing can be reverted exactly on disable/delete
ALTER TABLE extensions
  ADD COLUMN IF NOT EXISTS webphone_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS webphone_webrtc_ext TEXT,
  ADD COLUMN IF NOT EXISTS webphone_sip_secret TEXT,
  ADD COLUMN IF NOT EXISTS webphone_status TEXT,
  ADD COLUMN IF NOT EXISTS webphone_provisioned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS webphone_pair_prev_followme TEXT;
