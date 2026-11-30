-- Enable Row Level Security on every table in the `public` schema.
--
-- Context
-- -------
-- Supabase auto-exposes every `public` schema table through PostgREST at
-- https://<project>.supabase.co/rest/v1/<table>. When RLS is DISABLED, anyone
-- with the project's anon key (which ships in the frontend bundle as
-- NEXT_PUBLIC_SUPABASE_ANON_KEY and is therefore public) can read the entire
-- table via that REST path. Supabase's weekly security advisor flags this as
-- `rls_disabled_in_public` / `sensitive_columns_exposed`.
--
-- WiseCall's app does not use PostgREST — all data access goes through the
-- backend's pg.Pool connection (role `postgres`, which has BYPASSRLS=true) and
-- Supabase Auth only uses the `auth` schema. So enabling standard RLS (NOT
-- `FORCE`) seals the REST path without affecting any app functionality:
--
--   * `postgres` role           → BYPASSRLS=true, always sees everything
--   * table owner (also `postgres`) → bypasses RLS unless FORCE is used
--   * `service_role` (dashboard) → BYPASSRLS=true, always sees everything
--   * `anon` / `authenticated` via PostgREST → gated by policies; with no
--     policies defined, these roles get zero rows (the desired behavior)
--
-- If the frontend ever starts talking to PostgREST directly, add per-table
-- CREATE POLICY statements below to open specific rows to anon/authenticated.
--
-- Safety
-- ------
-- This migration uses `ENABLE ROW LEVEL SECURITY` (not FORCE), so the table
-- owner continues to bypass the gate. It is idempotent — running it on a
-- table that already has RLS enabled is a no-op.

BEGIN;

ALTER TABLE public.accounts                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_months              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_extensions           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_provision_logs       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.devices                     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.extensions                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freepbx_extension_directory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freepbx_user_credentials    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_email_integrations   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interaction_metadata        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interactions                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.numbers                     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provision_logs              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_settings               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sites                       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_health_snapshots     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_metrics_samples      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_account_memberships    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_extensions             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_permission_overrides   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_portal_invitations     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users                       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voicemail_messages          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.yealink_provisions          ENABLE ROW LEVEL SECURITY;

COMMIT;
