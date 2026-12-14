import { SIP_TRANSPORTS, SIP_TRANSPORT_DEFAULT_PORTS, SIP_TRANSPORT_LABELS, isSipTransport } from '@wisecall/types/catalog';
import { BadRequestError } from '../../utils/errors.ts';

/** Transport codes in phone config files (Yealink, AudioCodes). */
export const TRANSPORT_CODES = { udp: 0, tcp: 1, tls: 2 };

export function isPort(value) {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

/**
 * How provisioned phones reach Asterisk, from the global provision settings (Yealink page):
 * each transport's port and the transport for devices on Auto. Unsaved values fall back to
 * the standard ports and UDP.
 * @param {object} provisionSettings  Global provision settings (snake_case).
 * @returns {{ defaultTransport: 'udp'|'tcp'|'tls', ports: Record<'udp'|'tcp'|'tls', number> }}
 */
export function phoneTransports(provisionSettings) {
  const ps = provisionSettings || {};
  const ports = Object.fromEntries(SIP_TRANSPORTS.map((t) => {
    const port = Number(ps.sip_ports?.[t]);
    return [t, isPort(port) ? port : SIP_TRANSPORT_DEFAULT_PORTS[t]];
  }));
  return { defaultTransport: isSipTransport(ps.default_transport) ? ps.default_transport : 'udp', ports };
}

/**
 * Where a provisioned line registers: its Asterisk device's transport (Auto = the default
 * transport), on that transport's port.
 * @param {string|null} transport  The Asterisk device's transport ('udp' | 'tcp' | 'tls'; empty = Auto).
 * @returns {{ transport: 'udp'|'tcp'|'tls', port: number }}
 */
export function lineSipTarget(transport, provisionSettings) {
  const { defaultTransport, ports } = phoneTransports(provisionSettings);
  const chosen = isSipTransport(transport) ? transport : defaultTransport;
  return { transport: chosen, port: ports[chosen] };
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
      'Pick one Transport for the ATA on the Devices page.'
    );
  }
  return lineSipTarget(chosen[0] || null, provisionSettings);
}
