BEGIN;

INSERT INTO permissions (key, description, category) VALUES
  ('wakeup_calls.settings', 'Manage wakeup call settings', 'client')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  category = EXCLUDED.category;

INSERT INTO role_permissions (role, permission_id)
SELECT rp.role, target.id
FROM role_permissions rp
JOIN permissions source ON source.id = rp.permission_id
JOIN permissions target ON target.key = 'wakeup_calls.settings'
WHERE source.key = 'wakeup_calls.view'
ON CONFLICT (role, permission_id) DO NOTHING;

COMMIT;
