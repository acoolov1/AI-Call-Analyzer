import { DESTINATION_TYPES, DESTINATION_TYPE_LABELS, type DestinationType } from '@wisecall/types'

/** The destination picker options, shared by Inbound Routes and Numbers. */
export const DESTINATION_OPTIONS = DESTINATION_TYPES.map((value) => ({ value, label: DESTINATION_TYPE_LABELS[value] }))

/** "Extension 200 · Inna Akulov", "Hangup". `extensionText` describes the target extension. */
export function destinationLabel(destType: DestinationType, extensionText: string): string {
  return destType === 'extension' ? `Extension ${extensionText}` : 'Hangup'
}
