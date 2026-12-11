import type { AsteriskInboundDestType } from '@wisecall/types'

/** Where an inbound call can go. Shared by Inbound Routes and Numbers. */
export const DESTINATION_OPTIONS: { value: AsteriskInboundDestType; label: string }[] = [
  { value: 'extension', label: 'Extension' },
  { value: 'hangup', label: 'Hangup' },
]

/** "Extension 200 · Inna Akulov", "Hangup". `extensionText` describes the target extension. */
export function destinationLabel(destType: AsteriskInboundDestType, extensionText: string): string {
  return destType === 'extension' ? `Extension ${extensionText}` : 'Hangup'
}
