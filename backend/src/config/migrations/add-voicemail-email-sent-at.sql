-- Tracks when a notification email was successfully sent for a voicemail row.
-- NULL means "not sent yet"; only one email is ever sent per row.
ALTER TABLE voicemail_messages
  ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ;
