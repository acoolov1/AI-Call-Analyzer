-- Remove FreePBX/Twilio-only permission keys (Asterisk-only platform).
-- These back the removed PBX System, PBX Firewall, Bulk FreePBX, Twilio Settings, and
-- FreePBX Integration pages. Drops role_permissions rows first, then the catalog rows.

BEGIN;

DELETE FROM role_permissions
WHERE permission_id IN (
  SELECT id FROM permissions
  WHERE key LIKE 'pbx_system.%'
     OR key LIKE 'pbx_firewall.%'
     OR key LIKE 'bulk_freepbx.%'
     OR key LIKE 'twilio_settings.%'
     OR key LIKE 'freepbx_integration.%'
);

DELETE FROM permissions
WHERE key LIKE 'pbx_system.%'
   OR key LIKE 'pbx_firewall.%'
   OR key LIKE 'bulk_freepbx.%'
   OR key LIKE 'twilio_settings.%'
   OR key LIKE 'freepbx_integration.%';

COMMIT;
