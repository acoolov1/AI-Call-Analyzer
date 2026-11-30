BEGIN;

INSERT INTO permissions (key, description, category) VALUES
  ('call_history.recordings', 'View recording column in PBX call history', 'client')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  category = EXCLUDED.category;

INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = 'call_history.recordings'
WHERE source.key = 'call_history.view'
ON CONFLICT (role, permission_id) DO NOTHING;

COMMIT;
