-- Drop tables left over from the pre-Asterisk call-recording / AI-transcription stack.
-- Nothing in the app reads or writes them anymore.
--   site_settings            per-site OpenAI/provision settings (replaced by global_settings)
--   system_health_snapshots  old 5-minute health job output
--   billing_months           old audio-hours usage billing

DROP TABLE IF EXISTS core.site_settings;
DROP TABLE IF EXISTS core.system_health_snapshots;
DROP TABLE IF EXISTS core.billing_months;
