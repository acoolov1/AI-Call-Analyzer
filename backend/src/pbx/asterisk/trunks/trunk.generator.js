/**
 * PJSIP + dialplan config generator for trunks (external SIP provider lines).
 *
 * ONE generator serves BOTH trunk kinds via a scope-agnostic "owner" descriptor (see
 * tenantOwner / systemOwner below), so any change here applies to every trunk:
 *   - tenant trunk -> <tenantRoot>/<tag>/pjsip.trunks.conf       object name "<tag>-<name>"
 *   - system trunk -> <tenantRoot>/_system/pjsip.trunks.conf     object name "sys-<name>"
 * plus the matching extensions.trunks.conf landing context.
 *
 * MULTI-TENANCY: PJSIP object names share one global namespace, so every trunk object is
 * prefixed by its owner tag ("<tag>-<name>", e.g. t1003-sip.us or sys-twilio). This lets two
 * tenants (or a tenant and the box) each own a trunk called "sip.us" without colliding.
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

/**
 * An "owner" descriptor abstracts whether a trunk belongs to a tenant or to the whole box, so
 * the generator never needs to know the scope. It supplies the object-name prefix (tag) and
 * the default inbound landing context.
 */
export function tenantOwner(tenant) {
  return {
    scope: 'tenant',
    tag: tenant.tenantIdTag,
    label: tenant.tenantIdTag,
    defaultContext: `${tenant.contextPrefix}from-trunk`,
  };
}

/** The box-level owner for shared "system" trunks. */
export function systemOwner() {
  return {
    scope: 'system',
    tag: 'sys',
    label: 'system',
    defaultContext: 'from-system-trunk',
  };
}

/** Human label for file headers, e.g. "tenant t1003" or "system (box-level)". */
function ownerDesc(owner) {
  return owner.scope === 'system' ? 'system (box-level)' : `tenant ${owner.label}`;
}

/** Globally-unique PJSIP object name for a trunk: "<tag>-<name>". */
export function trunkObjectName(owner, trunk) {
  return `${owner.tag}-${sanitize(trunk.name)}`;
}

/** Transport object name on the box. Trunks default to UDP (FreePBX behavior). */
function trunkTransport(trunk) {
  const t = String(trunk.transport || '').trim().toLowerCase();
  if (t === 'tcp') return 'transport-tcp';
  if (t === 'tls') return 'transport-tls';
  return 'transport-udp';
}

/** Inbound landing context for a trunk (where provider calls arrive). */
function trunkContext(owner, trunk) {
  return trunk.context || owner.defaultContext;
}

function activeTrunks(trunks) {
  return (trunks || []).filter((t) => t && !t.disabled && t.sipServer && t.name);
}

/** Build the PJSIP trunk objects file for an owner (tenant or system). */
function buildTrunkPjsip(owner, trunks) {
  let out = `${HEADER}; PJSIP trunks for ${ownerDesc(owner)}\n`;
  for (const trunk of activeTrunks(trunks)) {
    const id = trunkObjectName(owner, trunk);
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
    out += `context=${trunkContext(owner, trunk)}\n`;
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

    // --- Identify (map INBOUND INVITEs to this trunk by source host/IP) ---
    // Required for EVERY provider trunk, not just ip-auth ones. Without a source match,
    // PJSIP can't associate the provider's inbound INVITE with this endpoint and rejects it
    // ("No matching endpoint found") BEFORE the dialplan/DID is ever evaluated -- so inbound
    // calls fail even though the trunk is registered and outbound works. (register/userpass
    // trunks like sip.us still need this: registration only covers OUTBOUND + qualify.)
    // Default to the trunk's SIP server host (resolved to its IP at config load); operators
    // add any extra provider media IPs/CIDRs via Match Hosts (comma/space separated). Both
    // tenant and system trunks flow through here, so both scopes get inbound matching.
    const matchHosts = String(trunk.matchHosts || trunk.sipServer || '')
      .split(/[\s,]+/)
      .map((h) => h.trim())
      .filter(Boolean);
    if (matchHosts.length) {
      out += `\n[${id}]\n`;
      out += `type=identify\n`;
      out += `endpoint=${id}\n`;
      // One match= per host so a hostname and extra provider IPs can coexist.
      for (const host of matchHosts) out += `match=${host}\n`;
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
 * patterns win over the `_X.` fallback).
 */
function buildTrunkDialplan(owner, trunks) {
  let out = `${HEADER}; Trunk inbound landing contexts for ${ownerDesc(owner)}\n`;
  const contexts = new Set(activeTrunks(trunks).map((t) => trunkContext(owner, t)));
  if (!contexts.size) contexts.add(owner.defaultContext);
  for (const ctx of contexts) {
    out += `\n[${ctx}]\n`;
    out += `; Inbound calls from provider trunks land here. Add DIDs via Inbound Routes.\n`;
    out += `exten => _X.,1,NoOp(wisecall ${owner.label} inbound ${ctx} - no route for \${EXTEN})\n`;
    out += ` same => n,Hangup(1)\n`;
    out += `exten => s,1,NoOp(wisecall ${owner.label} inbound ${ctx} - no DID)\n`;
    out += ` same => n,Hangup(1)\n`;
  }
  return out;
}

/** Build the {path, content} trunk files for an owner. `dir` is the on-server folder. */
export function generateTrunkFiles(owner, trunks, dir) {
  return [
    { path: `${dir}/pjsip.trunks.conf`, content: buildTrunkPjsip(owner, trunks) },
    { path: `${dir}/extensions.trunks.conf`, content: buildTrunkDialplan(owner, trunks) },
  ];
}

/** Back-compat wrapper: build the trunk files for a tenant. `tenantDir` is the folder. */
export function generateTenantTrunkFiles(tenant, trunks, tenantDir) {
  return generateTrunkFiles(tenantOwner(tenant), trunks, tenantDir);
}
