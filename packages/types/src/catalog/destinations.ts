/** Where a call can go. Shared by inbound routes, numbers and ring groups (unanswered calls). */
export const DESTINATION_TYPES = ['extension', 'ring_group', 'hangup'] as const

export type DestinationType = (typeof DESTINATION_TYPES)[number]

export const DESTINATION_TYPE_LABELS: Record<DestinationType, string> = {
  extension: 'Extension',
  ring_group: 'Ring Group',
  hangup: 'Hangup',
}

export function isDestinationType(value: unknown): value is DestinationType {
  return (DESTINATION_TYPES as readonly unknown[]).includes(value)
}
