/**
 * Dialplan generator for outbound routes, Class of Service, and inbound routes.
 *
 * Emits two files inside the tenant's folder (merged by Asterisk with the extension +
 * trunk dialplan via same-named contexts):
 *   <tenantDir>/extensions.routing.conf  — per-route contexts + per-class include contexts
 *   <tenantDir>/extensions.inbound.conf  — DID entries merged into the trunk landing contexts
 *
 * OUTBOUND (native Asterisk, no per-pattern CallerID trick):
 *   [<prefix>route-<id>]
 *     exten => _<prefix><match>,1,...        ; prefix dialed, then stripped via ${EXTEN:n}
 *      same => n,Dial(PJSIP/<prepend>${EXTEN:n}@<trunk>,60)   ; ordered trunks = failover
 *   Caller ID: the calling extension's number (endpoint channel variable) wins, else the
 *   route's number, else whatever the endpoint presents (see numbers/caller-id.js).
 *
 * CLASS OF SERVICE (VitalPBX-style): an extension's endpoint lands in its class context,
 * which `include`s the base internal context + the routes the class allows:
 *   [<prefix>cos-<slug>]
 *     include => <prefix>internal
 *     include => <prefix>route-<id>          ; default class includes ALL tenant routes
 *     include => <prefix>no-route            ; LAST: catch-all for unmatched/disallowed dials
 *
 * The <prefix>no-route catch-all (one per tenant) plays "your call cannot be completed as
 * dialed" + congestion when a number matches no internal ext and no allowed route, instead
 * of the line silently going dead (mirrors the VitalPBX cos-*-post tail).
 *
 * INBOUND: the tenant's routed numbers and its raw inbound routes merge into the trunk
 * landing contexts (tenant + shared system), beating the trunk generator's `_X.` catch-all
 * because specific patterns win:
 *   [<prefix>from-trunk] / [from-system-trunk]
 *     exten => <did>[/<cid>],1,Goto(<prefix>internal,<ext or ring group>,1)   ; or Hangup()
 */

import { OUTBOUND_CID_VAR, SITE_CID_VAR } from '../numbers/caller-id.js';
import { internalContext } from '../extensions/extension.generator.js';

const HEADER = '; Managed by wisecall. Do not edit by hand (regenerated on apply).\n';
const SYSTEM_TRUNK_CONTEXT = 'from-system-trunk';

/** Context name for a single outbound route. */
export function routeContext(tenant, route) {
  return `${tenant.contextPrefix}route-${route.id}`;
}

/** Context name for a class of service. */
export function cosContext(tenant, slug) {
  return `${tenant.contextPrefix}cos-${slug || 'default'}`;
}

/** Context name for the per-tenant "no matching route/permission" catch-all. */
function noRouteContext(tenant) {
  return `${tenant.contextPrefix}no-route`;
}

/**
 * Catch-all played when a dialed number matched no internal extension and none of the
 * routes allowed by the caller's Class of Service. Mirrors how VitalPBX
 * (tail of cos-<name>-post) terminates an unmatched outbound dial: speak a reason,
 * then congestion tone + hangup — instead of the line silently going dead. Included LAST in
 * every CoS context, and uses `_X.` (2+ digits, never leading `*`) so it can never shadow a
 * real route pattern, an internal extension, or a feature code — Asterisk always prefers the
 * most specific match across included contexts. The sounds ship with Asterisk core ("Your
 * call cannot be completed as dialed. Please check the number and dial again."), so no media
 * upload is required.
 *
 * We Answer() the channel before Playback rather than using Progress()+noanswer early media.
 * Early media is unreliable on WebRTC/softphone endpoints (e.g. our WSS webphone), which drop
 * the audio and give the caller silence-then-disconnect. Answering guarantees a media path so
 * the prompt is audible on every endpoint type; the brief "answered" state in CDR is the
 * normal cost of playing an announcement.
 */
function buildNoRouteContext(tenant) {
  const ctx = noRouteContext(tenant);
  let out = `\n[${ctx}]\n`;
  out += `exten => _X.,1,NoOp(wisecall ${tenant.tenantIdTag} no route/permission for \${EXTEN} in \${CONTEXT})\n`;
  out += ` same => n,Answer()\n`;
  out += ` same => n,Wait(1)\n`;
  out += ` same => n,Playback(silence/1&cannot-complete-as-dialed&check-number-dial-again)\n`;
  out += ` same => n,Wait(1)\n`;
  out += ` same => n,Congestion(5)\n`;
  out += ` same => n,Hangup()\n`;
  return out;
}

/**
 * Dialplan steps that set the outbound caller ID number, lowest priority first: the route's
 * number (else the account Main), then the caller's site Main when the route has no number,
 * then the extension's own number (see numbers/caller-id.js).
 */
function callerIdSteps(route, defaultCallerId) {
  const setIfPresent = (variable) =>
    ` same => n,ExecIf($["\${${variable}}"!=""]?Set(CALLERID(num)=\${${variable}}))\n`;
  let out = '';
  const base = route.callerId || defaultCallerId;
  if (base) out += ` same => n,Set(CALLERID(num)=${base})\n`;
  if (!route.callerId) out += setIfPresent(SITE_CID_VAR);
  return out + setIfPresent(OUTBOUND_CID_VAR);
}

/**
 * Build the outbound-routes + class contexts file.
 *   routes:  [{ id, name, callerId, patterns:[{prepend,prefix,matchPattern}], trunkObjects:[name] }]
 *   classes: [{ id, slug, isDefault, routeIds:[] }]
 *   defaultCallerId: the account Main's digits ('' if none)
 * `trunkObjects` is the ordered list of resolved PJSIP object names (service resolves + filters).
 */
function buildRouting(tenant, routes, classes, defaultCallerId) {
  let out = `${HEADER}; Outbound routes + classes of service for tenant ${tenant.tenantIdTag}\n`;
  const internal = internalContext(tenant);

  // --- Per-route contexts ---
  for (const route of routes) {
    const ctx = routeContext(tenant, route);
    const trunks = (route.trunkObjects || []).filter(Boolean);
    out += `\n[${ctx}]\n`;
    out += `; Route "${route.name}"\n`;
    if (!trunks.length) {
      out += `; (no trunks assigned — calls to this route are rejected)\n`;
    }
    const patterns = (route.patterns || []).filter((p) => p && p.matchPattern);
    for (const p of patterns) {
      const prefix = String(p.prefix || '');
      const prepend = String(p.prepend || '');
      const matchExten = `_${prefix}${p.matchPattern}`;
      // Strip the dialed prefix (${EXTEN:<prefixLen>}) and prepend any carrier digits.
      const dialNum = `${prepend}${prefix ? `\${EXTEN:${prefix.length}}` : '${EXTEN}'}`;
      out += `exten => ${matchExten},1,NoOp(wisecall ${tenant.tenantIdTag} out ${route.name} -> \${EXTEN})\n`;
      out += callerIdSteps(route, defaultCallerId);
      if (trunks.length) {
        for (const t of trunks) {
          out += ` same => n,Dial(PJSIP/${dialNum}@${t},60)\n`;
        }
      }
      out += ` same => n,Hangup()\n`;
    }
  }

  // --- Shared "no matching route/permission" catch-all (defined once per tenant) ---
  out += buildNoRouteContext(tenant);

  // --- Per-class include contexts ---
  const routeById = new Map(routes.map((r) => [r.id, r]));
  const haveDefault = classes.some((c) => c.isDefault);
  const allClasses = haveDefault ? classes : [...classes, { slug: 'default', isDefault: true, routeIds: [] }];
  const noRoute = noRouteContext(tenant);
  for (const cos of allClasses) {
    out += `\n[${cosContext(tenant, cos.slug)}]\n`;
    out += `include => ${internal}\n`;
    // Default class includes every route the tenant has; custom classes only their members.
    const ids = cos.isDefault ? routes.map((r) => r.id) : (cos.routeIds || []);
    for (const id of ids) {
      if (routeById.has(id)) out += `include => ${routeContext(tenant, routeById.get(id))}\n`;
    }
    // Catch-all MUST be last: only reached when no extension/route above matched.
    out += `include => ${noRoute}\n`;
  }

  return out;
}

/** Escape a DID/CID value for use as a dialplan extension token (strip whitespace/commas). */
function sanitizeToken(value) {
  return String(value || '').trim().replace(/[\s,]+/g, '');
}

/**
 * Build the inbound DID file. Each DID is emitted into BOTH the tenant's own landing context
 * and the shared system-trunk context, so it routes regardless of which trunk delivered it
 * (DID uniqueness across numbers, routes and tenants is enforced by the controllers).
 *   numbers: [{ did, destType, destValue }]       numbers routed on the Numbers page
 *   inbound: [{ did, cid, destType, destValue }]  raw inbound routes
 */
function buildInbound(tenant, numbers, inbound) {
  let out = `${HEADER}; Inbound DID routes for tenant ${tenant.tenantIdTag}\n`;
  const internal = internalContext(tenant);
  const tenantCtx = `${tenant.contextPrefix}from-trunk`;

  const emit = (route) => {
    const did = sanitizeToken(route.did);
    if (!did) return '';
    const cid = sanitizeToken(route.cid);
    const matchExten = cid ? `${did}/${cid}` : did;
    let block = `exten => ${matchExten},1,NoOp(wisecall ${tenant.tenantIdTag} in ${did}${cid ? '/' + cid : ''})\n`;
    if (route.destType === 'hangup') {
      block += ` same => n,Hangup()\n`;
    } else {
      block += ` same => n,Goto(${internal},${sanitizeToken(route.destValue)},1)\n`;
    }
    return block;
  };

  const routes = [
    ...numbers.map((n) => ({ ...n, cid: '' })),
    ...inbound,
  ].filter((r) => sanitizeToken(r.did));

  for (const ctx of [tenantCtx, SYSTEM_TRUNK_CONTEXT]) {
    out += `\n[${ctx}]\n`;
    if (!routes.length) out += `; (no inbound routes)\n`;
    for (const r of routes) out += emit(r);
  }

  return out;
}

/**
 * Build the {path, content} routing files for a tenant. `tenantDir` is the on-server folder.
 *   data = { routes, classes, numbers, inbound, defaultCallerId } (all resolved by the renderer).
 */
export function generateRoutingFiles(tenant, data, tenantDir) {
  const { routes, classes, numbers, inbound, defaultCallerId } = data;
  return [
    { path: `${tenantDir}/extensions.routing.conf`, content: buildRouting(tenant, routes, classes, defaultCallerId) },
    { path: `${tenantDir}/extensions.inbound.conf`, content: buildInbound(tenant, numbers, inbound) },
  ];
}
