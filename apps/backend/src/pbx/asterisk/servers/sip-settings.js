import { BadRequestError } from '../../../utils/errors.ts';

/**
 * A server's own Asterisk SIP settings (Servers > SIP Settings): transport ports, the RTP
 * range, NAT and a STUN server. Stored per server in servers.sip_settings (snake_case; keys
 * left out use these defaults) and written to the box as rtp.conf, http.conf and the shared
 * PJSIP transports, by provisioning and by the SIP Settings card alike.
 */
export const SIP_SETTINGS_DEFAULTS = Object.freeze({
  udpPort: 5060,
  tcpPort: 5060,
  tlsPort: 5061,
  wssPort: 8089,
  rtpStart: 10000,
  rtpEnd: 20000,
  externalAddress: '',
  localNets: [],
  stunServer: '',
});

/** Fields that live in the PJSIP transports or the HTTP TLS listener: changing them restarts Asterisk. */
const TRANSPORT_FIELDS = ['udpPort', 'tcpPort', 'tlsPort', 'wssPort', 'externalAddress', 'localNets'];

// TCP ports the box already uses: SSH, AMI, and plain HTTP for ARI (loopback).
const RESERVED_TCP_PORTS = { 22: 'SSH', 5038: 'AMI', 8088: 'ARI (plain HTTP)' };
const ARI_HTTP_PORT = 8088;

const HOST_RE = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const MAX_LOCAL_NETS = 20;

const SNAKE = {
  udpPort: 'udp_port', tcpPort: 'tcp_port', tlsPort: 'tls_port', wssPort: 'wss_port',
  rtpStart: 'rtp_start', rtpEnd: 'rtp_end', externalAddress: 'external_address',
  localNets: 'local_nets', stunServer: 'stun_server',
};

const isPort = (n) => Number.isInteger(n) && n >= 1 && n <= 65535;
const isCidr = (s) => {
  const [ip, bits, extra] = String(s).split('/');
  return extra === undefined && IPV4_RE.test(ip) && /^\d{1,2}$/.test(bits || '') && Number(bits) <= 32;
};
const isHostPort = (s) => {
  const [host, port, extra] = String(s).split(':');
  return extra === undefined && HOST_RE.test(host) && (port === undefined || isPort(Number(port)));
};

/** Saved settings (servers.sip_settings) with defaults filled in, camelCase. */
export function sipSettings(stored) {
  const s = stored && typeof stored === 'object' ? stored : {};
  const out = { ...SIP_SETTINGS_DEFAULTS };
  for (const [key, col] of Object.entries(SNAKE)) {
    if (s[col] !== undefined && s[col] !== null) out[key] = s[col];
  }
  return out;
}

/** The snake_case object stored in servers.sip_settings. */
export function toStoredSipSettings(settings) {
  return Object.fromEntries(Object.entries(SNAKE).map(([key, col]) => [col, settings[key]]));
}

/** Validate a full settings object from the API; returns it normalised or throws a 400. */
export function parseSipSettings(body) {
  const b = body && typeof body === 'object' ? body : {};
  const port = (key, label) => {
    const n = Number(b[key]);
    if (!isPort(n)) throw new BadRequestError(`${label} must be a number from 1 to 65535.`);
    return n;
  };
  const settings = {
    udpPort: port('udpPort', 'UDP port'),
    tcpPort: port('tcpPort', 'TCP port'),
    tlsPort: port('tlsPort', 'TLS port'),
    wssPort: port('wssPort', 'WSS port'),
    rtpStart: port('rtpStart', 'RTP start'),
    rtpEnd: port('rtpEnd', 'RTP end'),
    externalAddress: String(b.externalAddress ?? '').trim(),
    localNets: [...new Set((Array.isArray(b.localNets) ? b.localNets : []).map((n) => String(n).trim()).filter(Boolean))],
    stunServer: String(b.stunServer ?? '').trim(),
  };

  const tcpListeners = [['TCP', settings.tcpPort], ['TLS', settings.tlsPort], ['WSS', settings.wssPort]];
  for (const [label, p] of tcpListeners) {
    if (RESERVED_TCP_PORTS[p]) throw new BadRequestError(`${label} port ${p} is already used by ${RESERVED_TCP_PORTS[p]}.`);
  }
  for (let i = 0; i < tcpListeners.length; i += 1) {
    for (let j = i + 1; j < tcpListeners.length; j += 1) {
      if (tcpListeners[i][1] === tcpListeners[j][1]) {
        throw new BadRequestError(`${tcpListeners[i][0]} and ${tcpListeners[j][0]} can't share port ${tcpListeners[i][1]}.`);
      }
    }
  }
  if (settings.rtpStart < 1024 || settings.rtpStart >= settings.rtpEnd) {
    throw new BadRequestError('The RTP range must start at 1024 or above and end after it starts.');
  }
  if (settings.udpPort >= settings.rtpStart && settings.udpPort <= settings.rtpEnd) {
    throw new BadRequestError(`UDP port ${settings.udpPort} is inside the RTP range.`);
  }
  if (settings.externalAddress && !HOST_RE.test(settings.externalAddress)) {
    throw new BadRequestError('External address must be an IP address or a hostname.');
  }
  if (settings.localNets.length > MAX_LOCAL_NETS) {
    throw new BadRequestError(`At most ${MAX_LOCAL_NETS} local networks.`);
  }
  const badNet = settings.localNets.find((n) => !isCidr(n));
  if (badNet) throw new BadRequestError(`Local network "${badNet}" must be in CIDR form, e.g. 192.168.1.0/24.`);
  if (settings.stunServer && !isHostPort(settings.stunServer)) {
    throw new BadRequestError('STUN server must be a hostname or IP, optionally with :port.');
  }
  return settings;
}

/** Whether applying `next` over `current` changes the transports (and so restarts Asterisk). */
export function transportsDiffer(current, next) {
  return TRANSPORT_FIELDS.some((f) => JSON.stringify(current?.[f]) !== JSON.stringify(next[f]));
}

/** Same settings, field by field. */
export function sameSipSettings(a, b) {
  return Boolean(a) && Object.keys(SIP_SETTINGS_DEFAULTS).every((f) => JSON.stringify(a[f]) === JSON.stringify(b[f]));
}

/** The managed config files, keyed by their path under the Asterisk etc dir. */
export const SIP_CONFIG_FILES = ['rtp.conf', 'http.conf', 'wisecall/includes/transports.conf'];

/** Render the managed config files for these settings. */
export function renderSipConfigFiles(settings, { etc }) {
  const crt = `${etc}/keys/wildcard.crt`;
  const key = `${etc}/keys/wildcard.key`;
  const nat = [
    ...(settings.externalAddress
      ? [`external_media_address=${settings.externalAddress}`, `external_signaling_address=${settings.externalAddress}`]
      : []),
    ...settings.localNets.map((n) => `local_net=${n}`),
  ];
  const transport = (name, protocol, port, extra = []) => [
    `[${name}]`, 'type=transport', `protocol=${protocol}`, `bind=0.0.0.0:${port}`, ...extra,
  ].join('\n');

  return {
    'rtp.conf': [
      '; Managed by wisecall (Servers > SIP Settings).',
      '[general]',
      `rtpstart=${settings.rtpStart}`,
      `rtpend=${settings.rtpEnd}`,
      ...(settings.stunServer ? [`stunaddr=${settings.stunServer}`] : []),
      '',
    ].join('\n'),

    'http.conf': [
      `; Managed by wisecall (Servers > SIP Settings). Plain HTTP (${ARI_HTTP_PORT}) binds 127.0.0.1 only;`,
      `; TLS (${settings.wssPort}) serves ARI and WSS for WebRTC phones.`,
      '[general]',
      'enabled = yes',
      'bindaddr = 127.0.0.1',
      `bindport = ${ARI_HTTP_PORT}`,
      'tlsenable = yes',
      `tlsbindaddr = 0.0.0.0:${settings.wssPort}`,
      `tlscertfile = ${crt}`,
      `tlsprivatekey = ${key}`,
      '',
    ].join('\n'),

    'wisecall/includes/transports.conf': [
      '; Managed by wisecall (Servers > SIP Settings). Shared PJSIP transports for all tenants.',
      transport('transport-udp', 'udp', settings.udpPort, nat),
      '',
      '; TCP keeps a persistent connection, which is more reliable through NAT.',
      transport('transport-tcp', 'tcp', settings.tcpPort, nat),
      '',
      '; TLS needs its own port: one socket can\'t serve both plain TCP and TLS.',
      transport('transport-tls', 'tls', settings.tlsPort, [`cert_file=${crt}`, `priv_key_file=${key}`, 'method=tlsv1_2', ...nat]),
      '',
      '; WebRTC. Asterisk\'s HTTP TLS listener (http.conf) serves it, on the same port.',
      transport('transport-wss', 'wss', settings.wssPort),
      '',
    ].join('\n'),
  };
}

/** Parse an Asterisk .conf into { section: { key: [values] } }. */
function parseConf(text) {
  const sections = {};
  let current = null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/;.*$/, '').trim();
    if (!line) continue;
    const head = line.match(/^\[([^\]]+)\]/);
    if (head) {
      current = sections[head[1]] ||= {};
      continue;
    }
    const kv = line.match(/^([^=]+?)\s*=>?\s*(.*)$/);
    if (current && kv) (current[kv[1].trim()] ||= []).push(kv[2].trim());
  }
  return sections;
}

const bindPort = (value) => Number(String(value || '').split(':').pop()) || null;

/**
 * The settings the box is running, read back from its config files (keyed like
 * SIP_CONFIG_FILES). Missing values come back null, so they never match saved settings.
 */
export function liveSipSettings(files) {
  const rtp = parseConf(files['rtp.conf']).general || {};
  const http = parseConf(files['http.conf']).general || {};
  const transports = parseConf(files['wisecall/includes/transports.conf']);
  const udp = transports['transport-udp'] || {};
  return {
    udpPort: bindPort(udp.bind?.[0]),
    tcpPort: bindPort(transports['transport-tcp']?.bind?.[0]),
    tlsPort: bindPort(transports['transport-tls']?.bind?.[0]),
    wssPort: bindPort(http.tlsbindaddr?.[0]),
    rtpStart: Number(rtp.rtpstart?.[0]) || null,
    rtpEnd: Number(rtp.rtpend?.[0]) || null,
    externalAddress: udp.external_signaling_address?.[0] || '',
    localNets: udp.local_net || [],
    stunServer: rtp.stunaddr?.[0] || '',
  };
}

/** Shell that prints each managed file between markers; pair with splitSipConfigFiles. */
export function catSipConfigFilesCommand(etc, sudo = '') {
  return SIP_CONFIG_FILES.map((f) => `echo '==FILE ${f}=='; ${sudo}cat ${etc}/${f} 2>/dev/null`).join('; ');
}

/** Split catSipConfigFilesCommand output back into { path: content }. */
export function splitSipConfigFiles(output) {
  const files = {};
  const parts = String(output || '').split(/^==FILE (.+)==$/m);
  for (let i = 1; i < parts.length; i += 2) files[parts[i]] = parts[i + 1].replace(/^\n/, '');
  return files;
}
