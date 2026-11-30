/**
 * PJSIP + dialplan config generator for a tenant's trunks (external SIP provider lines).
 *
 * Emits FreePBX-style object-type config inside the tenant's folder:
 *   <tenantRoot>/<tag>/pjsip.trunks.conf       (endpoint + aor [+ auth] [+ identify] [+ registration])
 *   <tenantRoot>/<tag>/extensions.trunks.conf  ([<prefix>from-trunk] landing context)
 *
 * MULTI-TENANCY: PJSIP object names share one global namespace, so every trunk object is
 * named "<tag>-<name>" (e.g. t1003-sip.us). This lets two tenants each own a trunk called
 * "sip.us" on the shared box.
 *
 * DEFAULTS: FreePBX writes ~40 lines per trunk, but most equal Asterisk's own PJSIP
 * defaults. We only emit the ones that MATTER (verified against Asterisk 22 + the live
 * FreePBX 17 sip.us trunk): context, codecs, aor contact, identify match, direct_media=no,
 * rtp_symmetric=yes, force_rport, rewrite_contact, dtmf_mode, send_connected_line=no.
 * Everything Asterisk already defaults correctly (t38_*, fax_detect, user_eq_phone,
 * trust_id_inbound, rtp_keepalive, language) is intentionally omitted — no bloat.
 */

const HEADER = '; Managed by wisecall. Do not edit by hand (regenerated on apply).\n';

const DEFAULT_CODECS = 'ulaw,alaw,gsm,g726,g722';

/** PJSIP section names only allow a limited set; keep dots like FreePBX, slug the rest. */
function sanitize(name) {
  return String(name || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Globally-unique PJSIP object name for a trunk: "<tag>-<name>". */
export function trunkObjectName(tenant, trunk) {
  return `${tenant.tenantIdTag}-${sanitize(trunk.name)}`;
}

/** Transport object name on the box. Trunks default to UDP (FreePBX behavior). */
function trunkTransport(trunk) {
  const t = String(trunk.transport || '').trim().toLowerCase();
  if (t === 'tcp') return 'transport-tcp';
  if (t === 'tls') return 'transport-tls';
  return 'transport-udp';
}

/** Inbound landing context for a trunk (where provider calls arrive). */
function trunkContext(tenant, trunk) {
  return trunk.context || `${tenant.contextPrefix}from-trunk`;
}

function activeTrunks(trunks) {
  return (trunks || []).filter((t) => t && !t.disabled && t.sipServer && t.name);
}

/** Build the per-tenant PJSIP trunk objects file. */
function buildTrunkPjsip(tenant, trunks) {
  let out = `${HEADER}; PJSIP trunks for tenant ${tenant.tenantIdTag}\n`;
  for (const trunk of activeTrunks(trunks)) {
    const id = trunkObjectName(tenant, trunk);
    const transport = trunkTransport(trunk);
    const port = Number(trunk.sipServerPort) || 5060;
    const codecs = (trunk.codecs || DEFAULT_CODECS).trim();
    const isUserpass = trunk.authMode === 'userpass';
    const registers = isUserpass && trunk.register === 'send';

    out += `\n; ===== Trunk: ${trunk.name} (${trunk.authMode}${registers ? '/register' : ''}) =====\n`;

    // --- Endpoint ---
    out += `[${id}]\n`;
    out += `type=endpoint\n`;
    out += `transport=${transport}\n`;
    out += `context=${trunkContext(tenant, trunk)}\n`;
    out += `disallow=all\n`;
    out += `allow=${codecs}\n`;
    out += `aors=${id}\n`;
    if (isUserpass) out += `outbound_auth=${id}\n`;
    if (trunk.fromDomain) out += `from_domain=${trunk.fromDomain}\n`;
    if (trunk.fromUser) out += `from_user=${trunk.fromUser}\n`;
    // Media/NAT handling — differs from Asterisk defaults; required for trunks.
    out += `direct_media=no\n`;
    out += `rtp_symmetric=yes\n`;
    out += `force_rport=yes\n`;
    out += `rewrite_contact=yes\n`;
    out += `dtmf_mode=auto\n`;
    out += `send_connected_line=no\n`;
    out += `trust_id_inbound=no\n`;
    // Arbitrary per-trunk endpoint overrides.
    for (const [k, v] of Object.entries(trunk.extra || {})) out += `${k}=${v}\n`;

    // --- AOR (where outbound INVITEs are sent) ---
    out += `\n[${id}]\n`;
    out += `type=aor\n`;
    out += `contact=sip:${trunk.sipServer}:${port}\n`;
    out += `qualify_frequency=${Number(trunk.qualifyFrequency) || 60}\n`;

    // --- Auth (credentials trunks only) ---
    if (isUserpass && trunk.authUsername) {
      out += `\n[${id}]\n`;
      out += `type=auth\n`;
      out += `auth_type=userpass\n`;
      out += `username=${trunk.authUsername}\n`;
      out += `password=${trunk.authPassword || ''}\n`;
    }

    // --- Identify (IP-based trunks: map inbound by source host) ---
    if (trunk.authMode === 'ip') {
      out += `\n[${id}]\n`;
      out += `type=identify\n`;
      out += `endpoint=${id}\n`;
      out += `match=${trunk.matchHosts || trunk.sipServer}\n`;
    }

    // --- Registration (send-register trunks only) ---
    if (registers) {
      const user = trunk.authUsername || '';
      out += `\n[${id}]\n`;
      out += `type=registration\n`;
      out += `transport=${transport}\n`;
      out += `outbound_auth=${id}\n`;
      out += `server_uri=sip:${trunk.sipServer}:${port}\n`;
      out += `client_uri=sip:${user}@${trunk.sipServer}:${port}\n`;
      out += `retry_interval=60\n`;
      out += `forbidden_retry_interval=30\n`;
      out += `fatal_retry_interval=30\n`;
      out += `max_retries=10000\n`;
      out += `expiration=${Number(trunk.expiration) || 300}\n`;
      out += `auth_rejection_permanent=no\n`;
    }
  }
  return out;
}

/**
 * Build the per-tenant trunk dialplan file: a landing context per distinct trunk context.
 * For now each is a safe catch-all (Inbound Routes will later add specific DID extens to
 * the SAME context — Asterisk merges same-named contexts across files, and specific
 * patterns win over the `_.` fallback).
 */
function buildTrunkDialplan(tenant, trunks) {
  let out = `${HEADER}; Trunk inbound landing contexts for tenant ${tenant.tenantIdTag}\n`;
  const contexts = new Set(activeTrunks(trunks).map((t) => trunkContext(tenant, t)));
  if (!contexts.size) contexts.add(`${tenant.contextPrefix}from-trunk`);
  for (const ctx of contexts) {
    out += `\n[${ctx}]\n`;
    out += `; Inbound calls from provider trunks land here. Add DIDs via Inbound Routes.\n`;
    out += `exten => _.,1,NoOp(wisecall ${tenant.tenantIdTag} inbound ${ctx} - no route for \${EXTEN})\n`;
    out += ` same => n,Hangup(1)\n`;
    out += `exten => s,1,NoOp(wisecall ${tenant.tenantIdTag} inbound ${ctx} - no DID)\n`;
    out += ` same => n,Hangup(1)\n`;
  }
  return out;
}

/** Build the {path, content} trunk files for a tenant. `tenantDir` is the on-server folder. */
export function generateTenantTrunkFiles(tenant, trunks, tenantDir) {
  return [
    { path: `${tenantDir}/pjsip.trunks.conf`, content: buildTrunkPjsip(tenant, trunks) },
    { path: `${tenantDir}/extensions.trunks.conf`, content: buildTrunkDialplan(tenant, trunks) },
  ];
}
