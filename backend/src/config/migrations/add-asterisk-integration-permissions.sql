-- Asterisk Integration permissions
-- Additive only: seeds the Asterisk integration permission keys and grants them to
-- platform operators (super_admin + admin), plus a fleet-management permission.

BEGIN;

INSERT INTO permissions (key, description, category) VALUES
  ('asterisk_integration.view', 'View Asterisk integration',        'admin'),
  ('asterisk_integration.edit', 'Manage Asterisk integration',      'admin'),
  ('asterisk_servers.manage',   'Manage Asterisk server fleet',     'admin')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  category = EXCLUDED.category;

-- Grant asterisk_integration.view to platform operators.
INSERT INTO role_permissions (role, permission_id)
SELECT r.role, target.id
FROM (VALUES ('super_admin'), ('admin')) AS r(role)
JOIN permissions target ON target.key = 'asterisk_integration.view'
ON CONFLICT (role, permission_id) DO NOTHING;

-- Grant asterisk_integration.edit to platform operators.
INSERT INTO role_permissions (role, permission_id)
SELECT r.role, target.id
FROM (VALUES ('super_admin'), ('admin')) AS r(role)
JOIN permissions target ON target.key = 'asterisk_integration.edit'
ON CONFLICT (role, permission_id) DO NOTHING;

-- Fleet management is platform-level: grant only to super_admin and admin.
INSERT INTO role_permissions (role, permission_id)
SELECT r.role, target.id
FROM (VALUES ('super_admin'), ('admin')) AS r(role)
JOIN permissions target ON target.key = 'asterisk_servers.manage'
ON CONFLICT (role, permission_id) DO NOTHING;

COMMIT;
