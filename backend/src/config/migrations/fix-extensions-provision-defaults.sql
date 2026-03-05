-- Ensure provision fields are only set when a device is provisioned (mac_address present).
-- Earlier versions created sip_port/transport_type with defaults (5060/UDP), which polluted PBX-cached rows.

ALTER TABLE extensions
  ALTER COLUMN sip_port DROP DEFAULT,
  ALTER COLUMN sip_port DROP NOT NULL,
  ALTER COLUMN transport_type DROP DEFAULT,
  ALTER COLUMN transport_type DROP NOT NULL;

-- Clear provision-only fields for rows that are not provisioned.
UPDATE extensions
SET sip_port = NULL,
    transport_type = NULL
WHERE mac_address IS NULL;

