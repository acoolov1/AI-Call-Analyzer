-- Per-type permissions for the new Fax extension type, granted to the same roles as the
-- other extension types (copied from rooms, action by action). Re-running is harmless.

INSERT INTO core.permissions (key, description, category) VALUES
  ('extensions.fax.view',   'View fax extensions card',       'client'),
  ('extensions.fax.edit',   'Create/update fax extensions',   'client'),
  ('extensions.fax.delete', 'Delete fax extensions',          'client')
ON CONFLICT (key) DO UPDATE SET description = EXCLUDED.description, category = EXCLUDED.category;

INSERT INTO core.role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM core.role_permissions rp
JOIN core.permissions source ON source.id = rp.permission_id
JOIN core.permissions target ON target.key = replace(source.key, 'extensions.rooms.', 'extensions.fax.')
WHERE source.key IN ('extensions.rooms.view', 'extensions.rooms.edit', 'extensions.rooms.delete')
ON CONFLICT (role, permission_id) DO NOTHING;
