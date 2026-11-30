-- Remove the legacy /settings/freepbx/extensions page artifacts:
--   * call_history_excluded_inbound_extensions
--   * call_history_excluded_outbound_extensions
--   * call_history_excluded_internal_extensions
--   * call_recording_overrides
-- and the extensions_settings.view / extensions_settings.edit permission rows.
-- Idempotent: safe to re-run.

BEGIN;

-- Strip the four legacy JSONB keys from every account's freepbx_settings.
UPDATE accounts
SET freepbx_settings = freepbx_settings
  - 'call_history_excluded_inbound_extensions'
  - 'call_history_excluded_outbound_extensions'
  - 'call_history_excluded_internal_extensions'
  - 'call_recording_overrides'
WHERE freepbx_settings ?| ARRAY[
  'call_history_excluded_inbound_extensions',
  'call_history_excluded_outbound_extensions',
  'call_history_excluded_internal_extensions',
  'call_recording_overrides'
];

-- Strip the same keys from any user-scoped freepbx_settings JSONB rows.
UPDATE users
SET freepbx_settings = freepbx_settings
  - 'call_history_excluded_inbound_extensions'
  - 'call_history_excluded_outbound_extensions'
  - 'call_history_excluded_internal_extensions'
  - 'call_recording_overrides'
WHERE freepbx_settings IS NOT NULL
  AND freepbx_settings ?| ARRAY[
    'call_history_excluded_inbound_extensions',
    'call_history_excluded_outbound_extensions',
    'call_history_excluded_internal_extensions',
    'call_recording_overrides'
  ];

-- Strip the same keys from the deprecated site_settings table if it exists.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'site_settings'
  ) THEN
    UPDATE site_settings
    SET freepbx_settings = freepbx_settings
      - 'call_history_excluded_inbound_extensions'
      - 'call_history_excluded_outbound_extensions'
      - 'call_history_excluded_internal_extensions'
      - 'call_recording_overrides'
    WHERE freepbx_settings ?| ARRAY[
      'call_history_excluded_inbound_extensions',
      'call_history_excluded_outbound_extensions',
      'call_history_excluded_internal_extensions',
      'call_recording_overrides'
    ];
  END IF;
END
$$;

-- Drop the now-unused permission rows.
-- Role grants and user overrides cascade via FK ON DELETE CASCADE.
DELETE FROM permissions
WHERE key IN ('extensions_settings.view', 'extensions_settings.edit');

COMMIT;
