/** Where a call can go. Shared by inbound routes, numbers and ring groups (unanswered calls). */
export const DESTINATION_TYPES = [
  'extension',
  'voicemail_unavailable',
  'voicemail_busy',
  'voicemail_beep',
  'ring_group',
  'hangup',
] as const

export type DestinationType = (typeof DESTINATION_TYPES)[number]

export const DESTINATION_TYPE_LABELS: Record<DestinationType, string> = {
  extension: 'Extension',
  voicemail_unavailable: 'Voicemail (unavailable greeting)',
  voicemail_busy: 'Voicemail (busy greeting)',
  voicemail_beep: 'Voicemail (beep only)',
  ring_group: 'Ring Group',
  hangup: 'Hangup',
}

/** Straight to an extension's mailbox, named by what the caller hears before the beep. */
export const VOICEMAIL_DESTINATION_TYPES = ['voicemail_unavailable', 'voicemail_busy', 'voicemail_beep'] as const

export type VoicemailDestinationType = (typeof VOICEMAIL_DESTINATION_TYPES)[number]

export function isDestinationType(value: unknown): value is DestinationType {
  return (DESTINATION_TYPES as readonly unknown[]).includes(value)
}

export function isVoicemailDestination(value: unknown): value is VoicemailDestinationType {
  return (VOICEMAIL_DESTINATION_TYPES as readonly unknown[]).includes(value)
}

/** Destinations that name an extension: ringing it, or its mailbox. */
export function isExtensionDestination(value: unknown): value is 'extension' | VoicemailDestinationType {
  return value === 'extension' || isVoicemailDestination(value)
}
