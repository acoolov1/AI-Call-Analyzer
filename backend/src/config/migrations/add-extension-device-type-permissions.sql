BEGIN;

INSERT INTO permissions (key, description, category) VALUES
  ('extensions.users.view', 'View user extensions card', 'client'),
  ('extensions.users.edit', 'Create/update user extensions', 'client'),
  ('extensions.users.delete', 'Delete user extensions', 'client'),
  ('extensions.departments.view', 'View department extensions card', 'client'),
  ('extensions.departments.edit', 'Create/update department extensions', 'client'),
  ('extensions.departments.delete', 'Delete department extensions', 'client'),
  ('extensions.common_area.view', 'View common area extensions card', 'client'),
  ('extensions.common_area.edit', 'Create/update common area extensions', 'client'),
  ('extensions.common_area.delete', 'Delete common area extensions', 'client'),
  ('extensions.rooms.view', 'View room extensions card', 'client'),
  ('extensions.rooms.edit', 'Create/update room extensions', 'client'),
  ('extensions.rooms.delete', 'Delete room extensions', 'client'),
  ('devices.phone.view', 'View phone devices card', 'client'),
  ('devices.phone.edit', 'Create/update phone devices', 'client'),
  ('devices.phone.delete', 'Delete phone devices', 'client'),
  ('devices.ata.view', 'View ATA devices card', 'client'),
  ('devices.ata.edit', 'Create/update ATA devices', 'client'),
  ('devices.ata.delete', 'Delete ATA devices', 'client')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  category = EXCLUDED.category;

INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = CASE source.key
  WHEN 'extensions.view' THEN 'extensions.users.view'
  WHEN 'extensions.edit' THEN 'extensions.users.edit'
  WHEN 'extensions.delete' THEN 'extensions.users.delete'
END
WHERE source.key IN ('extensions.view', 'extensions.edit', 'extensions.delete')
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = CASE source.key
  WHEN 'extensions.view' THEN 'extensions.departments.view'
  WHEN 'extensions.edit' THEN 'extensions.departments.edit'
  WHEN 'extensions.delete' THEN 'extensions.departments.delete'
END
WHERE source.key IN ('extensions.view', 'extensions.edit', 'extensions.delete')
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = CASE source.key
  WHEN 'extensions.view' THEN 'extensions.common_area.view'
  WHEN 'extensions.edit' THEN 'extensions.common_area.edit'
  WHEN 'extensions.delete' THEN 'extensions.common_area.delete'
END
WHERE source.key IN ('extensions.view', 'extensions.edit', 'extensions.delete')
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = CASE source.key
  WHEN 'extensions.view' THEN 'extensions.rooms.view'
  WHEN 'extensions.edit' THEN 'extensions.rooms.edit'
  WHEN 'extensions.delete' THEN 'extensions.rooms.delete'
END
WHERE source.key IN ('extensions.view', 'extensions.edit', 'extensions.delete')
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = CASE source.key
  WHEN 'devices.view' THEN 'devices.phone.view'
  WHEN 'devices.edit' THEN 'devices.phone.edit'
  WHEN 'devices.delete' THEN 'devices.phone.delete'
END
WHERE source.key IN ('devices.view', 'devices.edit', 'devices.delete')
ON CONFLICT (role, permission_id) DO NOTHING;

INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = CASE source.key
  WHEN 'devices.view' THEN 'devices.ata.view'
  WHEN 'devices.edit' THEN 'devices.ata.edit'
  WHEN 'devices.delete' THEN 'devices.ata.delete'
END
WHERE source.key IN ('devices.view', 'devices.edit', 'devices.delete')
ON CONFLICT (role, permission_id) DO NOTHING;

COMMIT;
