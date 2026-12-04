-- Link a hardware device's SIP account slot (device_extensions row) to a specific
-- Asterisk PJSIP device by its sip_username (e.g. "t1003-500" or "t1003-500-1").
--
-- This is a SOFT reference only: the value lives in the core app DB while the device it
-- points at lives in the separate wisecall_asterisk DB. Keeping it as a plain nullable
-- TEXT column (no FK) deliberately decouples the two databases. FreePBX accounts leave
-- this NULL and keep registering as the bare extension number.

ALTER TABLE device_extensions
  ADD COLUMN IF NOT EXISTS asterisk_device_username TEXT;
