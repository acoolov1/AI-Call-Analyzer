/**
 * Version profile for Asterisk 22 (LTS) — the Phase 1 baseline, BUILT FROM SOURCE from
 * the official Asterisk tarball on Debian 12 (see provisioning/scripts/bootstrap.sh).
 * There is no reliable Sangoma/Debian apt package for Asterisk 22 on bookworm, so the
 * source build is the dependable path. Captures version-specific knobs so config
 * generation and provisioning can branch on the profile rather than hard-coding
 * assumptions. Values here reflect Asterisk 22 conventions.
 */
export const ast22 = {
  version: '22',
  label: 'Asterisk 22 (LTS)',
  // Installed by building from source; bootstrap.sh fetches this tarball.
  sourceTarball: 'asterisk-22-current.tar.gz',
  // PJSIP is the only SIP channel driver (chan_sip removed).
  sipDriver: 'pjsip',
  // WebRTC/WSS is supported out of the box.
  supportsWss: true,
  // Default on-server paths (stock Debian package layout).
  paths: {
    etc: '/etc/asterisk',
    wisecallRoot: '/etc/asterisk/wisecall',
    // <astspooldir>/voicemail: one folder per voicemail context.
    voicemailSpool: '/var/spool/asterisk/voicemail',
    runUser: 'asterisk',
  },
  // Transports we provision on the shared instance.
  transports: ['udp', 'tls', 'wss'],
  // `module.conf`/feature notes that differ by version can be recorded here.
  notes: 'Baseline profile. chan_sip unavailable; use res_pjsip. ARI + AMI enabled, locked to localhost + wisecall IP.',
};
