/**
 * PJSIP + dialplan config generator for a tenant's extensions.
 *
 * Emits object-type files (auth/aor/endpoint split) inside the tenant's folder:
 *   <tenantRoot>/<tag>/pjsip.auth.conf
 *   <tenantRoot>/<tag>/pjsip.aor.conf
 *   <tenantRoot>/<tag>/pjsip.endpoint.conf
 *   <tenantRoot>/<tag>/extensions.conf   ([<tag>-internal] dialplan)
 *   <tenantRoot>/<tag>/voicemail.conf
 *
 * MULTI-TENANCY: PJSIP object names share one global namespace across the whole Asterisk
 * instance, so every endpoint/auth/aor is named "<tag>-<extension>" (e.g. t1003-1000).
 * This is the VitalPBX prefix approach and lets t1003 and t1004 both own extension 1000.
 *
 * MULTI-DEVICE (VitalPBX): a single extension owns one OR MORE devices (PJSIP endpoints)
 * that ring together. Each device is its own auth/aor/endpoint named by its sip_username
 * (e.g. t1003-500 for the desk device, t1003-500-wp for the browser webphone). The dialed
 * number inside the tenant stays the bare extension ("500"); dialing it rings every
 * ring-enabled device via Dial(PJSIP/dev1&PJSIP/dev2,...).
 */

import { OUTBOUND_CID_VAR, SITE_CID_VAR } from '../numbers/caller-id.js';

/** Per-tenant voicemail context, e.g. t1003-vm (contextPrefix already ends with '-'). */
export function voicemailContext(tenant) {
  return `${tenant.contextPrefix}vm`;
}

/** The tenant's internal dialplan context: extensions, ring groups and feature codes. */
export function internalContext(tenant) {
  return `${tenant.contextPrefix}internal`;
}

/** All of an extension's devices (falls back to the single `device` convenience field). */
function devicesOf(ext) {
  if (Array.isArray(ext.devices) && ext.devices.length) return ext.devices;
  return ext.device ? [ext.device] : [];
}

/**
 * What dialing the extension rings: `PJSIP/<device>` for each ring-enabled device of an
 * enabled extension. Ring groups dial members through this too.
 */
export function dialTargets(ext) {
  if (ext.status === 'disabled') return [];
  return devicesOf(ext).filter((d) => d && d.ring !== false).map((d) => `PJSIP/${d.sipUsername}`);
}

/** Endpoint variable that lets *97 open the caller's own mailbox without the PIN. */
const VM_SKIP_PIN_VAR = 'WISECALL_VM_SKIP_PIN';

/** Is voicemail actually usable for this extension (enabled + has a PIN)? */
function vmActive(ext) {
  return Boolean(ext.voicemailEnabled && ext.voicemailPin);
}

// Map a user-facing transport choice to the shared transport object name on the box.
const TRANSPORT_NAMES = {
  udp: 'transport-udp',
  tcp: 'transport-tcp',
  tls: 'transport-tls',
  wss: 'transport-wss',
};

/**
 * Resolve the PJSIP `transport=` for a device:
 *   - WebRTC devices ALWAYS use the wss transport (media is DTLS-SRTP over WebSocket).
 *   - Otherwise honor the device's chosen transport (udp|tcp|tls); accepts either the
 *     short token ("tcp") or the full object name ("transport-tcp").
 *   - Empty/unknown => null ("Auto"): Asterisk then uses whatever transport the device
 *     registered with, which is what lets a phone register over TCP and get a direct,
 *     reachable contact (no push-proxy).
 */
function resolveTransport(d) {
  if (d.webrtc) return TRANSPORT_NAMES.wss;
  const t = String(d.transport || '').trim().toLowerCase();
  if (!t) return null;
  if (t.startsWith('transport-')) return t;
  return TRANSPORT_NAMES[t] || null;
}

const HEADER = '; Managed by wisecall. Do not edit by hand (regenerated on apply).\n';

// Default extension codec list (no opus). All built-in Asterisk codecs, so every
// pairing bridges/transcodes without codec_opus.
const DEFAULT_CODECS = 'ulaw,alaw,gsm,g726,g722';

function buildAuth(tenant, exts) {
  let out = `${HEADER}; PJSIP auth objects for tenant ${tenant.tenantIdTag}\n`;
  for (const ext of exts) {
    if (ext.status === 'disabled') continue;
    for (const d of devicesOf(ext)) {
      const id = d.sipUsername;
      out += `\n[${id}]\n`;
      out += `type=auth\n`;
      out += `auth_type=userpass\n`;
      out += `username=${id}\n`;
      out += `password=${d.sipSecret}\n`;
    }
  }
  return out;
}

function buildAor(tenant, exts) {
  let out = `${HEADER}; PJSIP AOR objects for tenant ${tenant.tenantIdTag}\n`;
  for (const ext of exts) {
    if (ext.status === 'disabled') continue;
    for (const d of devicesOf(ext)) {
      const id = d.sipUsername;
      out += `\n[${id}]\n`;
      out += `type=aor\n`;
      // Default is 1. One device = one AOR here (multi-device rings via the Dial
      // fan-out across endpoints, NOT via multiple contacts), so a single contact is right.
      // With max_contacts=1 + remove_existing, a client that also uses a push proxy (e.g.
      // Bria/Counterpath) can't pile up push contacts that evict the live direct contact:
      // there's always exactly ONE contact (the most recent registration). Raise per-device
      // only when the SAME credentials must register on several phones at once.
      out += `max_contacts=${Number(d.maxContacts) || 1}\n`;
      out += `remove_existing=yes\n`;
      // Qualify keepalive: Asterisk sends OPTIONS every 60s, which also keeps the NAT
      // pinhole open so the registration binding stays reachable from the server side.
      out += `qualify_frequency=60\n`;
    }
  }
  return out;
}

function buildEndpoint(tenant, exts) {
  let out = `${HEADER}; PJSIP endpoints for tenant ${tenant.tenantIdTag}\n`;
  for (const ext of exts) {
    if (ext.status === 'disabled') continue;
    // Each endpoint lands in its Class of Service context (<prefix>cos-<slug>), which
    // includes the base internal context plus the outbound routes that class allows.
    // `cosSlug` is resolved by the service (null cos_id -> the tenant's default class).
    const context = `${tenant.contextPrefix}cos-${ext.cosSlug || 'default'}`;
    const cidName = (ext.displayName || ext.extension).replace(/"/g, '');
    for (const d of devicesOf(ext)) {
      const id = d.sipUsername;
      const codecs = (d.codecs || DEFAULT_CODECS).trim();
      const transport = resolveTransport(d);
      out += `\n[${id}]\n`;
      out += `type=endpoint\n`;
      out += `aors=${id}\n`;
      out += `auth=${id}\n`;
      out += `context=${context}\n`;
      if (transport) out += `transport=${transport}\n`;
      out += `disallow=all\n`;
      out += `allow=${codecs}\n`;
      out += `callerid="${cidName}" <${ext.extension}>\n`;
      // Applied by the outbound route dialplan only; internal calls keep the extension number.
      if (ext.outboundCallerId) out += `set_var=${OUTBOUND_CID_VAR}=${ext.outboundCallerId}\n`;
      if (ext.siteCallerId) out += `set_var=${SITE_CID_VAR}=${ext.siteCallerId}\n`;
      // NAT traversal + media handling. Asterisk's raw defaults
      // (rewrite_contact=no, rtp_symmetric=no, direct_media=yes) break phones behind NAT:
      // Asterisk would try to reach the phone's private LAN IP (from the Contact header),
      // causing failed call-backs and one-way audio. These make NAT'd desk phones work.
      out += `rtp_symmetric=yes\n`;
      out += `force_rport=yes\n`;
      out += `rewrite_contact=yes\n`;
      out += `direct_media=no\n`;
      out += `dtmf_mode=rfc4733\n`;
      // Message Waiting Indicator: bind the endpoint to its mailbox in the tenant vm context.
      if (vmActive(ext)) {
        out += `mailboxes=${ext.extension}@${voicemailContext(tenant)}\n`;
        if (ext.voicemailSkipPin) out += `set_var=${VM_SKIP_PIN_VAR}=1\n`;
      }
      if (d.webrtc) {
        // webrtc=yes is Asterisk shorthand that enables use_avpf, media_encryption=dtls,
        // dtls_verify=fingerprint, dtls_setup=actpass, ice_support, rtcp_mux and
        // media_use_received_transport. dtls_auto_generate_cert makes per-session certs.
        out += `webrtc=yes\n`;
        out += `dtls_auto_generate_cert=yes\n`;
      }
      // Arbitrary per-device PJSIP overrides (endpoint section only).
      for (const [k, v] of Object.entries(d.extra || {})) {
        out += `${k}=${v}\n`;
      }
    }
  }
  return out;
}

function buildDialplan(tenant, exts) {
  const vmCtx = voicemailContext(tenant);
  let out = `${HEADER}; Dialplan for tenant ${tenant.tenantIdTag}\n`;
  out += `\n[${internalContext(tenant)}]\n`;
  for (const ext of exts) {
    const targets = dialTargets(ext);
    if (!targets.length) continue; // disabled, or nothing to ring (e.g. virtual/voicemail-only)
    // VitalPBX multi-device: ring every enabled device together with '&'.
    out += `exten => ${ext.extension},1,NoOp(wisecall ${tenant.tenantIdTag} -> ${ext.extension})\n`;
    out += ` same => n,Dial(${targets.join('&')},20)\n`;
    if (vmActive(ext)) {
      // On no-answer/busy, drop to the mailbox (b=busy greeting, u=unavailable greeting).
      out += ` same => n,Voicemail(${ext.extension}@${vmCtx},\${IF($["\${DIALSTATUS}"="BUSY"]?b:u)})\n`;
    }
    out += ` same => n,Hangup()\n`;
  }
  // Feature codes (scoped to this tenant's context so they never collide across tenants):
  //   *97  check MY mailbox (the caller's extension; no PIN from its own phones when it skips it)
  //   *98  check ANY mailbox (prompts for mailbox + PIN)
  //   *43  echo test (verify two-way audio with a single phone)
  out += `\nexten => *97,1,VoiceMailMain(\${CALLERID(num)}@${vmCtx},\${IF($["\${${VM_SKIP_PIN_VAR}}"="1"]?s)})\n`;
  out += ` same => n,Hangup()\n`;
  out += `exten => *98,1,VoiceMailMain(@${vmCtx})\n`;
  out += ` same => n,Hangup()\n`;
  out += `exten => *43,1,Answer()\n`;
  out += ` same => n,Echo()\n`;
  out += ` same => n,Hangup()\n`;
  return out;
}

// What the envelope says before a message: "message received <today | yesterday | date> at
// <h:mm am/pm>" (the stock zones' wording).
const ENVELOPE_FORMAT = "'vm-received' Q 'digits/at' IMp";

/** The tenant's voicemail zone for an IANA timezone, e.g. t1003-america_new_york. */
function voicemailZone(tenant, timezone) {
  return `${tenant.tenantIdTag}-${timezone.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
}

const yesNo = (value) => (value ? 'yes' : 'no');

/**
 * Per-tenant voicemail.conf: one mailbox per voicemail-enabled extension, inside the
 * tenant's own context (e.g. [t1003-vm]) so mailbox numbers never collide across tenants.
 * Format: <mailbox> => <pin>,<name>,<email>,,<options>
 * Each mailbox tells times in its site timezone (`ext.timezone`), through zones added to the
 * global [zonemessages] of the stock voicemail.conf.
 */
function buildVoicemail(tenant, exts) {
  const vmCtx = voicemailContext(tenant);
  const mailboxes = exts.filter(vmActive);
  let out = `${HEADER}; Voicemail mailboxes for tenant ${tenant.tenantIdTag}\n`;

  const zones = new Map(mailboxes.map((ext) => [voicemailZone(tenant, ext.timezone), ext.timezone]));
  if (zones.size) {
    out += '\n[zonemessages](+)\n';
    for (const [zone, timezone] of zones) out += `${zone}=${timezone}|${ENVELOPE_FORMAT}\n`;
  }

  out += `\n[${vmCtx}]\n`;
  for (const ext of mailboxes) {
    const name = (ext.displayName || ext.extension).replace(/[,|]/g, ' ');
    const email = (ext.email || '').replace(/[,|]/g, '');
    const options = [
      ...(email ? ['attach=yes', 'delete=no'] : []),
      `saycid=${yesNo(ext.voicemailSayCallerId)}`,
      `envelope=${yesNo(ext.voicemailEnvelope)}`,
      `tz=${voicemailZone(tenant, ext.timezone)}`,
    ];
    out += `${ext.extension} => ${ext.voicemailPin},${name},${email},,${options.join('|')}\n`;
  }
  return out;
}

/**
 * Build the full set of {path, content} files for a tenant given its extensions
 * (each with devices carrying decrypted secrets). `tenantDir` is the on-server folder.
 */
export function generateTenantExtensionFiles(tenant, exts, tenantDir) {
  return [
    { path: `${tenantDir}/pjsip.auth.conf`, content: buildAuth(tenant, exts) },
    { path: `${tenantDir}/pjsip.aor.conf`, content: buildAor(tenant, exts) },
    { path: `${tenantDir}/pjsip.endpoint.conf`, content: buildEndpoint(tenant, exts) },
    { path: `${tenantDir}/extensions.conf`, content: buildDialplan(tenant, exts) },
    { path: `${tenantDir}/voicemail.conf`, content: buildVoicemail(tenant, exts) },
  ];
}
