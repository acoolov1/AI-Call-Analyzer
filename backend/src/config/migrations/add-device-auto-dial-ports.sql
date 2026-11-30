-- Add auto_dial_ports column for Audiocodes hotline/auto-dial configuration
-- Stores comma-separated port numbers, e.g. "1,2,3"
ALTER TABLE devices ADD COLUMN IF NOT EXISTS auto_dial_ports TEXT;
