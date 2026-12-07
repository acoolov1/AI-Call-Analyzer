-- Instance-wide switch for public self-service sign-up (POST /api/v1/public/auth/signup).
-- Super admins flip it from the Accounts page. Admin-created accounts and invitations are
-- not affected.

ALTER TABLE core.global_settings
  ADD COLUMN IF NOT EXISTS signups_enabled BOOLEAN NOT NULL DEFAULT TRUE;

INSERT INTO core.global_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;
