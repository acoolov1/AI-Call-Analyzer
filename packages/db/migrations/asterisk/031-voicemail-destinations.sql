-- Voicemail destinations: straight to an extension's mailbox, with its unavailable greeting,
-- its busy greeting, or just the beep. Like 'extension' they name the extension (numbers and
-- ring groups by id, inbound routes by its number), so no new columns.

ALTER TABLE asterisk.numbers
  DROP CONSTRAINT numbers_dest_type_check,
  DROP CONSTRAINT numbers_dest_extension_check,
  ADD CONSTRAINT numbers_dest_type_check CHECK (dest_type IN (
    'extension', 'voicemail_unavailable', 'voicemail_busy', 'voicemail_beep', 'ring_group', 'hangup')),
  ADD CONSTRAINT numbers_dest_extension_check CHECK (
    COALESCE(dest_type IN ('extension', 'voicemail_unavailable', 'voicemail_busy', 'voicemail_beep'), false)
      = (extension_id IS NOT NULL));

ALTER TABLE asterisk.ring_groups
  DROP CONSTRAINT ring_groups_noanswer_dest_type_check,
  DROP CONSTRAINT ring_groups_noanswer_extension_check,
  ADD CONSTRAINT ring_groups_noanswer_dest_type_check CHECK (noanswer_dest_type IN (
    'extension', 'voicemail_unavailable', 'voicemail_busy', 'voicemail_beep', 'ring_group', 'hangup')),
  ADD CONSTRAINT ring_groups_noanswer_extension_check CHECK (
    (noanswer_dest_type IN ('extension', 'voicemail_unavailable', 'voicemail_busy', 'voicemail_beep'))
      = (noanswer_extension_id IS NOT NULL));

ALTER TABLE asterisk.inbound_routes
  DROP CONSTRAINT inbound_routes_dest_type_chk,
  ADD CONSTRAINT inbound_routes_dest_type_chk CHECK (dest_type IN (
    'extension', 'voicemail_unavailable', 'voicemail_busy', 'voicemail_beep', 'ring_group', 'hangup'));
