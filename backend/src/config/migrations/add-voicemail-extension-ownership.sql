ALTER TABLE voicemail_messages
  ADD COLUMN IF NOT EXISTS extension_id UUID REFERENCES extensions(id) ON DELETE SET NULL;

ALTER TABLE voicemail_messages
  ALTER COLUMN user_id DROP NOT NULL;

ALTER TABLE voicemail_messages
  DROP CONSTRAINT IF EXISTS voicemail_messages_user_id_fkey;

ALTER TABLE voicemail_messages
  ADD CONSTRAINT voicemail_messages_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

UPDATE voicemail_messages vm
SET account_id = u.account_id,
    site_id = u.site_id
FROM users u
WHERE vm.user_id = u.id
  AND (vm.account_id IS DISTINCT FROM u.account_id OR vm.site_id IS DISTINCT FROM u.site_id);

UPDATE voicemail_messages vm
SET extension_id = e.id,
    site_id = COALESCE(vm.site_id, e.site_id)
FROM extensions e
WHERE vm.account_id = e.account_id
  AND vm.mailbox = e.ext_number
  AND (vm.extension_id IS DISTINCT FROM e.id OR (vm.site_id IS NULL AND e.site_id IS NOT NULL));

DROP INDEX IF EXISTS idx_voicemail_messages_user_identity;
DROP INDEX IF EXISTS idx_voicemail_messages_user_received;
DROP INDEX IF EXISTS idx_voicemail_messages_user_status;
DROP INDEX IF EXISTS idx_voicemail_messages_user_last_seen;
DROP INDEX IF EXISTS idx_voicemail_messages_user_folder_msg;

ALTER TABLE voicemail_messages
  DROP CONSTRAINT IF EXISTS voicemail_messages_user_id_vm_context_mailbox_folder_msg_id_key;

ALTER TABLE voicemail_messages
  ADD CONSTRAINT voicemail_messages_account_id_vm_context_mailbox_folder_msg_id_key
  UNIQUE (account_id, vm_context, mailbox, folder, msg_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_voicemail_messages_account_identity
  ON voicemail_messages(account_id, vm_context, mailbox, pbx_identity)
  WHERE pbx_identity IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_voicemail_messages_extension_id
  ON voicemail_messages(extension_id);

CREATE INDEX IF NOT EXISTS idx_voicemail_messages_extension_received
  ON voicemail_messages(extension_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_voicemail_messages_extension_status
  ON voicemail_messages(extension_id, status);

CREATE INDEX IF NOT EXISTS idx_voicemail_messages_extension_last_seen
  ON voicemail_messages(extension_id, last_seen_at DESC);
