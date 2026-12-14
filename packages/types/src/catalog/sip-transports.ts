/** How a SIP phone talks to Asterisk. The webphone always uses WSS and is not listed here. */
export const SIP_TRANSPORTS = ['udp', 'tcp', 'tls'] as const
export type SipTransport = (typeof SIP_TRANSPORTS)[number]

export const SIP_TRANSPORT_LABELS: Record<SipTransport, string> = { udp: 'UDP', tcp: 'TCP', tls: 'TLS' }

/** Standard SIP ports: each transport's port until the Yealink provisioning page saves its own. */
export const SIP_TRANSPORT_DEFAULT_PORTS: Record<SipTransport, number> = { udp: 5060, tcp: 5060, tls: 5061 }

export function isSipTransport(value: unknown): value is SipTransport {
  return typeof value === 'string' && (SIP_TRANSPORTS as readonly string[]).includes(value)
}

/** ATAs register over UDP or TCP (the Adtran TA924e has no TLS). */
export const ATA_SIP_TRANSPORTS = ['udp', 'tcp'] as const satisfies readonly SipTransport[]
export type AtaSipTransport = (typeof ATA_SIP_TRANSPORTS)[number]

export function isAtaSipTransport(value: unknown): value is AtaSipTransport {
  return typeof value === 'string' && (ATA_SIP_TRANSPORTS as readonly string[]).includes(value)
}
