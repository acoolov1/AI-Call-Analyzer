-- OpenAI settings no longer live on accounts. The old code kept the platform API key on the
-- super admin's account; the upcoming OpenAI integration stores its settings at platform level.

ALTER TABLE core.accounts DROP COLUMN IF EXISTS openai_settings;
