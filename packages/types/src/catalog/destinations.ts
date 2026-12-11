/** Where an inbound call can go. Shared by inbound routes and numbers. */
export const DESTINATION_TYPES = ['extension', 'hangup'] as const

export type DestinationType = (typeof DESTINATION_TYPES)[number]

export const DESTINATION_TYPE_LABELS: Record<DestinationType, string> = {
  extension: 'Extension',
  hangup: 'Hangup',
}

export function isDestinationType(value: unknown): value is DestinationType {
  return (DESTINATION_TYPES as readonly unknown[]).includes(value)
}
