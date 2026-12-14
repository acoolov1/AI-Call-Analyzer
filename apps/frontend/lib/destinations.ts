import { DESTINATION_TYPE_LABELS, type DestinationType, type RingGroup } from '@wisecall/types'

/** "Extension 200 · Inna Akulov", "Ring Group 600 · Sales", "Hangup". `targetText` describes the extension or group. */
export function destinationLabel(destType: DestinationType, targetText: string): string {
  return destType === 'hangup' ? DESTINATION_TYPE_LABELS.hangup : `${DESTINATION_TYPE_LABELS[destType]} ${targetText}`
}

/** "600 · Sales" */
export function ringGroupLabel(group: Pick<RingGroup, 'number' | 'name'>): string {
  return `${group.number} \u00b7 ${group.name}`
}
