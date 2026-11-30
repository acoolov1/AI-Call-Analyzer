-- Add sip_domain column for Adtran SIP trunk domain line
-- Used to emit: domain "<ipaddress>" under voice trunk (two-way audio / NAT scenarios)
ALTER TABLE devices ADD COLUMN IF NOT EXISTS sip_domain TEXT;
