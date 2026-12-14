import { SIP_TRANSPORT_LABELS } from '@wisecall/types'
import type { PhoneTransports, SipTransport } from '@wisecall/types'

/** "TLS · port 5061", with the port set on the Yealink page (just "TLS" until it loads). */
export function transportOptionLabel(transport: SipTransport, phoneTransports?: PhoneTransports) {
  const label = SIP_TRANSPORT_LABELS[transport]
  return phoneTransports ? `${label} · port ${phoneTransports.ports[transport]}` : label
}

/** The Auto choice, naming the transport and port it resolves to. */
export function autoTransportLabel(phoneTransports?: PhoneTransports) {
  return phoneTransports
    ? `Auto (global default: ${transportOptionLabel(phoneTransports.defaultTransport, phoneTransports)})`
    : 'Auto (global default)'
}
