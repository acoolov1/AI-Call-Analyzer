-- RBAC Permissions Catalog Migration
-- Seeds all module-level permission keys and default role_permissions.

BEGIN;

-- Remove old coarse-grained permission data seeded by migrate-accounts-sites
DELETE FROM role_permissions
WHERE permission_id IN (
  SELECT id FROM permissions
  WHERE key IN ('use_app', 'manage_freepbx_manager', 'manage_platform', 'manage_account', 'manage_site')
);
DELETE FROM permissions
WHERE key IN ('use_app', 'manage_freepbx_manager', 'manage_platform', 'manage_account', 'manage_site');

-- Seed granular permission keys
INSERT INTO permissions (key, description, category) VALUES
  -- Client-Facing Modules
  ('home.view',                'View home dashboard',            'client'),
  ('call_history.view',        'View PBX call history',          'client'),
  ('call_history.recordings',  'View recording column in PBX call history', 'client'),
  ('interactions.view',        'View interactions',              'client'),
  ('interactions.edit',        'Create/update interactions',     'client'),
  ('interactions.delete',      'Delete interactions',            'client'),
  ('voicemail.view',           'View voicemail messages',        'client'),
  ('voicemail.edit',           'Manage voicemail messages',      'client'),
  ('voicemail.delete',         'Delete voicemail messages',      'client'),
  ('users.view',               'View account users',             'client'),
  ('users.edit',               'Create/update account users',    'client'),
  ('users.delete',             'Delete account users',           'client'),
  ('extensions.view',          'View extensions',                'client'),
  ('extensions.edit',          'Create/update extensions',       'client'),
  ('extensions.delete',        'Delete extensions',              'client'),
  ('extensions.users.view',    'View user extensions card',      'client'),
  ('extensions.users.edit',    'Create/update user extensions',  'client'),
  ('extensions.users.delete',  'Delete user extensions',         'client'),
  ('extensions.departments.view',   'View department extensions card',    'client'),
  ('extensions.departments.edit',   'Create/update department extensions', 'client'),
  ('extensions.departments.delete', 'Delete department extensions',        'client'),
  ('extensions.common_area.view',   'View common area extensions card',    'client'),
  ('extensions.common_area.edit',   'Create/update common area extensions','client'),
  ('extensions.common_area.delete', 'Delete common area extensions',       'client'),
  ('extensions.rooms.view',    'View room extensions card',      'client'),
  ('extensions.rooms.edit',    'Create/update room extensions',  'client'),
  ('extensions.rooms.delete',  'Delete room extensions',         'client'),
  ('devices.view',             'View devices',                   'client'),
  ('devices.edit',             'Create/update devices',          'client'),
  ('devices.delete',           'Delete devices',                 'client'),
  ('devices.phone.view',       'View phone devices card',        'client'),
  ('devices.phone.edit',       'Create/update phone devices',    'client'),
  ('devices.phone.delete',     'Delete phone devices',           'client'),
  ('devices.ata.view',         'View ATA devices card',          'client'),
  ('devices.ata.edit',         'Create/update ATA devices',      'client'),
  ('devices.ata.delete',       'Delete ATA devices',             'client'),
  ('numbers.view',             'View phone numbers',             'client'),
  ('numbers.edit',             'Create/update phone numbers',    'client'),
  ('numbers.delete',           'Delete phone numbers',           'client'),
  ('system_recordings.view',   'View system recordings',         'client'),
  ('system_recordings.edit',   'Create/update system recordings','client'),
  ('system_recordings.delete', 'Delete system recordings',       'client'),
  ('announcements.view',       'View announcements',             'client'),
  ('announcements.edit',       'Create/update announcements',    'client'),
  ('announcements.delete',     'Delete announcements',           'client'),
  ('music_on_hold.view',       'View music on hold',             'client'),
  ('music_on_hold.edit',       'Create/update music on hold',    'client'),
  ('music_on_hold.delete',     'Delete music on hold',           'client'),
  ('ring_groups.view',         'View ring groups',               'client'),
  ('ring_groups.edit',         'Create/update ring groups',      'client'),
  ('ring_groups.delete',       'Delete ring groups',             'client'),
  ('ivr.view',                 'View IVR menus',                 'client'),
  ('ivr.edit',                 'Create/update IVR menus',        'client'),
  ('ivr.delete',               'Delete IVR menus',               'client'),
  ('wakeup_calls.view',        'View wakeup calls',              'client'),
  ('wakeup_calls.settings',    'Manage wakeup call settings',    'client'),
  ('wakeup_calls.edit',        'Create/update wakeup calls',     'client'),
  ('wakeup_calls.delete',      'Delete wakeup calls',            'client'),
  ('billing.view',             'View billing information',       'client'),
  ('billing.edit',             'Manage billing settings',        'client'),
  ('account_settings.view',    'View account settings',          'client'),
  ('account_settings.edit',    'Manage account settings',        'client'),
  ('account_settings.delete',  'Delete account settings resources', 'client'),
  ('account_settings.profile.view', 'View profile settings card', 'client'),
  ('account_settings.profile.edit', 'Manage profile settings card', 'client'),
  ('account_settings.account.view', 'View account settings card', 'client'),
  ('account_settings.account.edit', 'Manage account settings card', 'client'),
  ('account_settings.sites.view', 'View sites settings card', 'client'),
  ('account_settings.sites.edit', 'Manage sites settings card', 'client'),
  ('account_settings.sites.delete', 'Delete sites from account settings', 'client'),
  ('account_settings.users.view', 'View users settings card', 'client'),
  ('account_settings.users.edit', 'Manage users settings card', 'client'),
  ('account_settings.users.delete', 'Delete users from account settings', 'client'),
  ('preferences.view',         'View user preferences',          'client'),
  ('preferences.edit',         'Manage user preferences',        'client'),
  -- Admin Modules
  ('trunks.view',              'View SIP trunks',                'admin'),
  ('trunks.edit',              'Create/update SIP trunks',       'admin'),
  ('inbound_routes.view',      'View inbound routes',            'admin'),
  ('inbound_routes.edit',      'Create/update inbound routes',   'admin'),
  ('inbound_routes.delete',    'Delete inbound routes',          'admin'),
  ('outbound_routes.view',     'View outbound routes',           'admin'),
  ('outbound_routes.edit',     'Create/update outbound routes',  'admin'),
  ('outbound_routes.delete',   'Delete outbound routes',         'admin'),
  ('class_of_service.view',    'View classes of service',        'admin'),
  ('class_of_service.edit',    'Create/update classes of service','admin'),
  ('class_of_service.delete',  'Delete classes of service',      'admin'),
  ('pbx_system.view',          'View PBX system status',         'admin'),
  ('pbx_firewall.view',        'View PBX firewall',              'admin'),
  ('pbx_firewall.edit',        'Manage PBX firewall',            'admin'),
  ('bulk_freepbx.view',        'View bulk FreePBX operations',   'admin'),
  ('bulk_freepbx.edit',        'Run bulk FreePBX operations',    'admin'),
  ('bulk_freepbx.delete',      'Delete bulk FreePBX data',       'admin'),
  ('accounts.view',            'View tenant accounts',           'admin'),
  ('accounts.edit',            'Create/update tenant accounts',  'admin'),
  ('accounts.delete',          'Delete tenant accounts',         'admin'),
  ('permissions.view',         'View permissions page',          'admin'),
  ('permissions.edit',         'Manage role and user permissions','admin'),
  ('twilio_settings.view',     'View Twilio settings',           'admin'),
  ('twilio_settings.edit',     'Manage Twilio settings',         'admin'),
  ('freepbx_integration.view', 'View FreePBX integration',       'admin'),
  ('freepbx_integration.edit', 'Manage FreePBX integration',     'admin'),
  ('openai_integration.view',  'View OpenAI integration',        'admin'),
  ('openai_integration.edit',  'Manage OpenAI integration',      'admin'),
  ('email_integration.view',   'View email integration',         'admin'),
  ('email_integration.edit',   'Manage email integration',       'admin'),
  ('yealink_provision.view',   'View Yealink provisioning',      'admin'),
  ('yealink_provision.edit',   'Manage Yealink provisioning',    'admin'),
  ('webphone_settings.view',   'View webphone settings',         'admin'),
  ('webphone_settings.edit',   'Manage webphone settings',       'admin'),
  ('system_monitor.view',      'View system monitor',            'admin')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  category = EXCLUDED.category;

-- Helper: collect all permission IDs for a given category
-- super_admin gets everything
INSERT INTO role_permissions (role, permission_id)
SELECT 'super_admin', id FROM permissions
ON CONFLICT (role, permission_id) DO NOTHING;

-- admin gets everything (same defaults as super_admin; editable on the UI unlike super_admin)
INSERT INTO role_permissions (role, permission_id)
SELECT 'admin', id FROM permissions
ON CONFLICT (role, permission_id) DO NOTHING;

-- account_owner gets all client-facing modules
INSERT INTO role_permissions (role, permission_id)
SELECT 'account_owner', id FROM permissions WHERE category = 'client'
ON CONFLICT (role, permission_id) DO NOTHING;

-- account_admin gets most client-facing: all view + most edit + most delete
INSERT INTO role_permissions (role, permission_id)
SELECT 'account_admin', id FROM permissions
WHERE category = 'client'
  AND key NOT IN ('billing.edit', 'users.delete')
ON CONFLICT (role, permission_id) DO NOTHING;

-- user gets basic view + preferences edit
INSERT INTO role_permissions (role, permission_id)
SELECT 'user', id FROM permissions
WHERE key IN (
  'home.view',
  'call_history.view',
  'call_history.recordings',
  'interactions.view',
  'voicemail.view',
  'account_settings.view',
  'account_settings.edit',
  'account_settings.profile.view',
  'account_settings.profile.edit',
  'account_settings.account.view',
  'preferences.view',
  'preferences.edit'
)
ON CONFLICT (role, permission_id) DO NOTHING;

COMMIT;
