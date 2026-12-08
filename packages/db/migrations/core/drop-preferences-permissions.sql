-- Drop the Preferences permission keys. The Preferences page is gone; its only setting
-- (timezone) lives in the Profile section of Account Settings, gated by account_settings.*.
-- role_permissions and user_permission_overrides rows go with them (ON DELETE CASCADE).

DELETE FROM core.permissions WHERE key IN ('preferences.view', 'preferences.edit');
