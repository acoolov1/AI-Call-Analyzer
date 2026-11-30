BEGIN;

INSERT INTO permissions (key, description, category) VALUES
  ('account_settings.delete', 'Delete account settings resources', 'client'),
  ('account_settings.profile.view', 'View profile settings card', 'client'),
  ('account_settings.profile.edit', 'Manage profile settings card', 'client'),
  ('account_settings.account.view', 'View account settings card', 'client'),
  ('account_settings.account.edit', 'Manage account settings card', 'client'),
  ('account_settings.sites.view', 'View sites settings card', 'client'),
  ('account_settings.sites.edit', 'Manage sites settings card', 'client'),
  ('account_settings.sites.delete', 'Delete sites from account settings', 'client'),
  ('account_settings.users.view', 'View users settings card', 'client'),
  ('account_settings.users.edit', 'Manage users settings card', 'client'),
  ('account_settings.users.delete', 'Delete users from account settings', 'client')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  category = EXCLUDED.category;

INSERT INTO role_permissions (role, permission_id)
SELECT 'super_admin', id
FROM permissions
WHERE key IN (
  'account_settings.delete',
  'account_settings.profile.view',
  'account_settings.profile.edit',
  'account_settings.account.view',
  'account_settings.account.edit',
  'account_settings.sites.view',
  'account_settings.sites.edit',
  'account_settings.sites.delete',
  'account_settings.users.view',
  'account_settings.users.edit',
  'account_settings.users.delete'
)
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT 'admin', id
FROM permissions
WHERE key IN (
  'account_settings.delete',
  'account_settings.profile.view',
  'account_settings.profile.edit',
  'account_settings.account.view',
  'account_settings.account.edit',
  'account_settings.sites.view',
  'account_settings.sites.edit',
  'account_settings.sites.delete',
  'account_settings.users.view',
  'account_settings.users.edit',
  'account_settings.users.delete'
)
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT 'account_owner', id
FROM permissions
WHERE key IN (
  'account_settings.delete',
  'account_settings.profile.view',
  'account_settings.profile.edit',
  'account_settings.account.view',
  'account_settings.account.edit',
  'account_settings.sites.view',
  'account_settings.sites.edit',
  'account_settings.sites.delete',
  'account_settings.users.view',
  'account_settings.users.edit',
  'account_settings.users.delete'
)
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT 'account_admin', id
FROM permissions
WHERE key IN (
  'account_settings.view',
  'account_settings.edit',
  'account_settings.delete',
  'account_settings.profile.view',
  'account_settings.profile.edit',
  'account_settings.account.view',
  'account_settings.account.edit',
  'account_settings.sites.view',
  'account_settings.sites.edit',
  'account_settings.sites.delete',
  'account_settings.users.view',
  'account_settings.users.edit',
  'account_settings.users.delete'
)
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT 'user', id
FROM permissions
WHERE key IN (
  'account_settings.view',
  'account_settings.edit',
  'account_settings.profile.view',
  'account_settings.profile.edit',
  'account_settings.account.view'
)
ON CONFLICT (role, permission_id) DO NOTHING;

COMMIT;
