-- Provisioned phones get a port per transport, set on the Yealink page, instead of one
-- default_sip_port. default_transport becomes the transport name instead of a 0/1/2 code.
-- The saved default port moves onto the saved default transport; the others start at the
-- standard ports.
--
-- Also drops accounts.provision_settings: every account uses the global settings.
-- Apply after the code that reads sip_ports is deployed.

UPDATE global_settings
SET provision_settings = (
      (provision_settings - 'default_sip_port' - 'default_transport')
      || jsonb_build_object(
           'default_transport', t.name,
           'sip_ports', jsonb_build_object('udp', 5060, 'tcp', 5060, 'tls', 5061)
             || CASE WHEN (provision_settings->>'default_sip_port') ~ '^[0-9]+$'
                     THEN jsonb_build_object(t.name, (provision_settings->>'default_sip_port')::int)
                     ELSE '{}'::jsonb END
         )
    ),
    updated_at = NOW()
FROM (
  SELECT id,
         CASE provision_settings->>'default_transport'
           WHEN '1' THEN 'tcp' WHEN '2' THEN 'tls' WHEN 'tcp' THEN 'tcp' WHEN 'tls' THEN 'tls'
           ELSE 'udp' END AS name
  FROM global_settings
) t
WHERE global_settings.id = t.id
  AND NOT (provision_settings ? 'sip_ports');

ALTER TABLE accounts DROP COLUMN IF EXISTS provision_settings;
