-- Asterisk Integration: per-server log-size alert threshold
--
-- Stores the wisecall MONITORING preference that drives the Logs section status dot: when the
-- total size of /var/log/asterisk exceeds this many bytes, the dot goes amber. This is a
-- wisecall UI/monitoring concept (not an Asterisk setting), so it lives in our DB per server.
-- NULL means "use the application default" (see LOG_ALERT_DEFAULT_BYTES in the logs controller).
--
-- Idempotent (re-run safe): guarded with IF NOT EXISTS.

BEGIN;

ALTER TABLE servers ADD COLUMN IF NOT EXISTS log_alert_bytes BIGINT;

COMMIT;
