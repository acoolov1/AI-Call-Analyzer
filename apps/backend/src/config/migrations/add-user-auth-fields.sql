-- Self-hosted auth schema.
-- Adds the columns + table needed to run authentication inside our own backend against the
-- local core database. Idempotent; the DDL re-applies cleanly.
--
--   users.password_hash      bcrypt hash ($2a$) — existing passwords keep working.
--   users.email_confirmed_at when the user confirmed their email.
--   password_reset_tokens    single-use, expiring tokens for our own password-reset flow.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS password_hash text,
  ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;

CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
  id         uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id ON public.password_reset_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_token_hash ON public.password_reset_tokens(token_hash);
