-- Asterisk Integration permissions (Phase 1)
-- Additive only: seeds the new permission keys and grants them to the same roles
-- that already have the analogous FreePBX integration permissions, plus a
-- fleet-management permission for platform operators.

BEGIN;

INSERT INTO permissions (key, description, category) VALUES
  ('asterisk_integration.view', 'View Asterisk integration',        'admin'),
  ('asterisk_integration.edit', 'Manage Asterisk integration',      'admin'),
  ('asterisk_servers.manage',   'Manage Asterisk server fleet',     'admin')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  category = EXCLUDED.category;

-- Grant asterisk_integration.view to every role that can view FreePBX integration.
INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = 'asterisk_integration.view'
WHERE source.key = 'freepbx_integration.view'
ON CONFLICT (role, permission_id) DO NOTHING;

-- Grant asterisk_integration.edit to every role that can edit FreePBX integration.
INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = 'asterisk_integration.edit'
WHERE source.key = 'freepbx_integration.edit'
ON CONFLICT (role, permission_id) DO NOTHING;

-- Fleet management is platform-level: grant only to super_admin and admin.
INSERT INTO role_permissions (role, permission_id)
SELECT r.role, target.id
FROM (VALUES ('super_admin'), ('admin')) AS r(role)
JOIN permissions target ON target.key = 'asterisk_servers.manage'
ON CONFLICT (role, permission_id) DO NOTHING;

COMMIT;
