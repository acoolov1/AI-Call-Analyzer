-- Migration: Remove legacy FreePBX Manager feature
--
-- Drops the freepbx_servers table, the users.can_use_freepbx_manager
-- capability flag, and the freepbx_manager.* / manage_freepbx_manager
-- permission rows. Role grants and user overrides referencing those
-- permission rows cascade automatically via the FKs on
-- role_permissions(permission_id) and user_permission_overrides(permission_id).

BEGIN;

DROP TABLE IF EXISTS freepbx_servers CASCADE;

ALTER TABLE users DROP COLUMN IF EXISTS can_use_freepbx_manager;

DELETE FROM permissions
WHERE key IN (
  'freepbx_manager.view',
  'freepbx_manager.edit',
  'freepbx_manager.delete',
  'manage_freepbx_manager'
);

COMMIT;
