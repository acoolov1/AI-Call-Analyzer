-- When the server last finished provisioning successfully; the Provision action is offered
-- only until then. Servers already running WiseCall (online, Asterisk detected) count as
-- provisioned.

ALTER TABLE asterisk.servers
  ADD COLUMN IF NOT EXISTS provisioned_at timestamptz;

UPDATE asterisk.servers
   SET provisioned_at = COALESCE(last_health_at, updated_at)
 WHERE provisioned_at IS NULL
   AND status = 'online'
   AND asterisk_version IS NOT NULL;
