-- A provisioned phone line registers with its extension's Asterisk device transport (Auto =
-- the global provisioning default), so hardware devices no longer carry their own SIP port or
-- transport. Apply after deploying the code that stops reading them.

BEGIN;

ALTER TABLE asterisk.hardware_devices
  DROP COLUMN sip_port,
  DROP COLUMN transport_type;

COMMIT;
