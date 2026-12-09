-- Align permission keys with the console as it is now.
--
--   * admins.*          platform staff management (Admins page); super_admin only by default.
--   * customer_users.*  the console Users page (customer users across accounts); same grants
--                       as accounts.* had, which used to gate it.
--   * asterisk_servers.view/edit/delete replace asterisk_servers.manage (same grants).
--   * Dropped: asterisk_integration.* (the tenant endpoints now follow accounts.*),
--     account_settings.edit/delete (each card has its own keys), webphone_settings.edit
--     (the page is read-only).
--
-- Grants are copied from the old keys before those are deleted, so re-running is harmless.

INSERT INTO core.permissions (key, description, category) VALUES
  ('admins.view',             'View platform staff',                     'admin'),
  ('admins.edit',             'Create and activate/deactivate staff',    'admin'),
  ('admins.delete',           'Delete platform staff',                   'admin'),
  ('customer_users.view',     'View customer users across accounts',     'admin'),
  ('customer_users.edit',     'Change customer users and their accounts','admin'),
  ('customer_users.delete',   'Delete customer users',                   'admin'),
  ('asterisk_servers.view',   'View Asterisk servers',                   'admin'),
  ('asterisk_servers.edit',   'Add, provision and configure servers',    'admin'),
  ('asterisk_servers.delete', 'Delete servers and system trunks',        'admin')
ON CONFLICT (key) DO UPDATE SET description = EXCLUDED.description, category = EXCLUDED.category;

INSERT INTO core.role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM core.role_permissions rp
JOIN core.permissions source ON source.id = rp.permission_id
JOIN (VALUES
  ('accounts.view',           'customer_users.view'),
  ('accounts.edit',           'customer_users.edit'),
  ('accounts.delete',         'customer_users.delete'),
  ('asterisk_servers.manage', 'asterisk_servers.view'),
  ('asterisk_servers.manage', 'asterisk_servers.edit'),
  ('asterisk_servers.manage', 'asterisk_servers.delete')
) AS map(source_key, target_key) ON map.source_key = source.key
JOIN core.permissions target ON target.key = map.target_key
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO core.role_permissions (role, permission_id)
SELECT 'super_admin', id FROM core.permissions WHERE key IN ('admins.view', 'admins.edit', 'admins.delete')
ON CONFLICT (role, permission_id) DO NOTHING;

-- role_permissions and user_permission_overrides rows go with them (ON DELETE CASCADE).
DELETE FROM core.permissions WHERE key IN (
  'asterisk_servers.manage',
  'asterisk_integration.view',
  'asterisk_integration.edit',
  'account_settings.edit',
  'account_settings.delete',
  'webphone_settings.edit'
);
