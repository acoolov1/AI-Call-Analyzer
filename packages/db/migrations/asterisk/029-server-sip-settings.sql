-- Each server's own Asterisk SIP settings (Servers > SIP Settings): transport ports, RTP
-- range, NAT and STUN, written to the box's rtp.conf, http.conf and PJSIP transports.
-- snake_case keys; a key left out uses the code default (5060/5060/5061/8089, RTP 10000-20000).

ALTER TABLE asterisk.servers
  ADD COLUMN IF NOT EXISTS sip_settings jsonb NOT NULL DEFAULT '{}'::jsonb;
