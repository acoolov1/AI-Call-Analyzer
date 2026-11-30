-- Per-extension voicemail-to-email destination.
-- Optional, WiseCall-managed (not synced from FreePBX). When set and the account-level
-- voicemail email feature is enabled, new voicemails for this extension are also emailed
-- to this address, in addition to any assigned user and the account-wide extra recipient.
ALTER TABLE extensions
  ADD COLUMN IF NOT EXISTS voicemail_to_email TEXT;
