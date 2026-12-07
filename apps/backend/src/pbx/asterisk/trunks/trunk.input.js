import { BadRequestError } from '../../../utils/errors.ts';

/**
 * Shared request-body validation for trunks, used by BOTH the per-tenant trunk controller and
 * the box-level system-trunk controller so the two surfaces accept exactly the same fields and
 * rules. Scope/ownership (tenant_id vs server_id) is handled by each controller, not here.
 */

const AUTH_MODES = ['ip', 'userpass'];
const REGISTER_MODES = ['none', 'send'];
const TRANSPORTS = ['', 'udp', 'tcp', 'tls'];

/** Validate + normalize the shared trunk fields from a request body. */
export function parseTrunkBody(b, { partial = false } = {}) {
  const out = {};

  if (b.name !== undefined || !partial) {
    const name = String(b.name || '').trim();
    if (!name || name.length > 120) throw new BadRequestError('Trunk name is required (max 120 chars).');
    out.name = name;
  }
  if (b.sipServer !== undefined || !partial) {
    const sipServer = String(b.sipServer || '').trim();
    if (!sipServer) throw new BadRequestError('SIP server (provider host) is required.');
    out.sipServer = sipServer;
  }
  if (b.sipServerPort !== undefined) {
    const port = Number(b.sipServerPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestError('SIP server port must be 1-65535.');
    out.sipServerPort = port;
  }
  const authMode = b.authMode !== undefined ? String(b.authMode).trim().toLowerCase() : (partial ? undefined : 'ip');
  if (authMode !== undefined) {
    if (!AUTH_MODES.includes(authMode)) throw new BadRequestError("Auth mode must be 'ip' or 'userpass'.");
    out.authMode = authMode;
  }
  if (b.register !== undefined) {
    const register = String(b.register).trim().toLowerCase();
    if (!REGISTER_MODES.includes(register)) throw new BadRequestError("Registration must be 'none' or 'send'.");
    out.register = register;
  }
  if (b.transport !== undefined) {
    const transport = String(b.transport || '').trim().toLowerCase();
    if (!TRANSPORTS.includes(transport)) throw new BadRequestError('Transport must be udp, tcp, tls, or empty.');
    out.transport = transport;
  }
  if (b.authUsername !== undefined) out.authUsername = String(b.authUsername || '').trim();
  if (b.authPassword !== undefined) out.authPassword = String(b.authPassword || '');
  if (b.fromDomain !== undefined) out.fromDomain = String(b.fromDomain || '').trim();
  if (b.fromUser !== undefined) out.fromUser = String(b.fromUser || '').trim();
  if (b.matchHosts !== undefined) out.matchHosts = String(b.matchHosts || '').trim();
  if (b.codecs !== undefined) out.codecs = String(b.codecs || '').trim();
  if (b.expiration !== undefined) out.expiration = Number(b.expiration) || 300;
  if (b.qualifyFrequency !== undefined) out.qualifyFrequency = Number(b.qualifyFrequency) || 60;
  if (b.maxChannels !== undefined) out.maxChannels = b.maxChannels ? Number(b.maxChannels) : null;
  if (b.outboundCid !== undefined) out.outboundCid = String(b.outboundCid || '').trim();
  if (b.context !== undefined) out.context = String(b.context || '').trim();
  if (b.disabled !== undefined) out.disabled = Boolean(b.disabled);
  if (b.extra !== undefined && typeof b.extra === 'object') out.extra = b.extra;

  return out;
}

/** Cross-field rules shared by create/update (operates on the effective merged values). */
export function validateCoherence(eff) {
  if (eff.authMode === 'userpass') {
    if (!eff.authUsername) throw new BadRequestError('Auth username is required for a credentials trunk.');
    if (eff.register === 'send' && !eff.authPasswordPresent) {
      throw new BadRequestError('A secret is required to register (send) a credentials trunk.');
    }
  }
}
