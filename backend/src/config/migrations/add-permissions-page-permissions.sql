BEGIN;

INSERT INTO permissions (key, description, category) VALUES
  ('permissions.view', 'View permissions page', 'admin'),
  ('permissions.edit', 'Manage role and user permissions', 'admin')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  category = EXCLUDED.category;

INSERT INTO role_permissions (role, permission_id)
SELECT 'super_admin', id
FROM permissions
WHERE key IN ('permissions.view', 'permissions.edit')
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT 'admin', id
FROM permissions
WHERE key IN ('permissions.view', 'permissions.edit')
ON CONFLICT (role, permission_id) DO NOTHING;

COMMIT;
