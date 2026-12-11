-- Outbound caller ID comes from the account's numbers (a site's Main number is chosen on the
-- Numbers page), so sites no longer carry their own caller ID fields.

ALTER TABLE core.sites
  DROP COLUMN IF EXISTS caller_id_name,
  DROP COLUMN IF EXISTS caller_id_number;
