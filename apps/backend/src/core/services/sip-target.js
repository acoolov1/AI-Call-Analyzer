import { SIP_TRANSPORT_LABELS, SIP_TRANSPORT_PORTS, isSipTransport } from '@wisecall/types/catalog';
import { BadRequestError } from '../../utils/errors.ts';

/** Transport codes in phone config files (Yealink, AudioCodes), also how global settings store the default. */
export const TRANSPORT_CODES = { udp: 0, tcp: 1, tls: 2 };
const TRANSPORT_BY_CODE = ['udp', 'tcp', 'tls'];

/**
 * Where a provisioned line registers: its Asterisk device's transport, on that transport's
 * port. A device left on Auto uses the global provisioning default.
 * @param {string|null} transport  The Asterisk device's transport ('udp' | 'tcp' | 'tls'; empty = Auto).
 * @param {object} provisionSettings  Global provision settings (snake_case).
 * @returns {{ transport: 'udp'|'tcp'|'tls', port: number }}
 */
export function lineSipTarget(transport, provisionSettings) {
  if (isSipTransport(transport)) return { transport, port: SIP_TRANSPORT_PORTS[transport] };
  const fallback = TRANSPORT_BY_CODE[provisionSettings?.default_transport] || 'udp';
  return { transport: fallback, port: Number(provisionSettings?.default_sip_port) || SIP_TRANSPORT_PORTS[fallback] };
}

/**
 * An ATA registers all its ports through one proxy, so the ports' devices must agree on a
 * transport (Auto ports go along with any).
 * @param {Array<{ext_number?: string, transport?: string|null}>} ataPorts  Ports carrying their Asterisk device transport.
 */
export function ataSipTarget(ataPorts, provisionSettings) {
  const used = (ataPorts || []).filter((p) => String(p?.ext_number || '').trim());
  const chosen = [...new Set(used.map((p) => p.transport).filter(isSipTransport))];
  if (chosen.length > 1) {
    throw new BadRequestError(
      `This ATA's ports use different transports (${chosen.map((t) => SIP_TRANSPORT_LABELS[t]).join(', ')}). ` +
      'Set its extensions to the same transport in Extensions.'
    );
  }
  return lineSipTarget(chosen[0] || null, provisionSettings);
}
