-- Per-mailbox voicemail options (Extensions > Enable Voicemail). Skip PIN lets the extension's
-- own phones check messages (*97) without the PIN; Caller ID and Envelope (when the message
-- was left, in the extension's site timezone) are said before each message.

ALTER TABLE asterisk.extensions
  ADD COLUMN IF NOT EXISTS voicemail_skip_pin boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS voicemail_say_cid boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS voicemail_envelope boolean NOT NULL DEFAULT false;
