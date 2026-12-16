/** Per-mailbox voicemail options, with what a new extension starts with. */
export const VOICEMAIL_OPTION_DEFAULTS = {
  /** Check messages (*97) from the extension's own phones without the PIN. */
  voicemailSkipPin: true,
  /** Say the caller's number before each message. */
  voicemailSayCallerId: false,
  /** Say when each message was left (in the extension's site timezone) before playing it. */
  voicemailEnvelope: false,
} as const

export type VoicemailOption = keyof typeof VOICEMAIL_OPTION_DEFAULTS

export const VOICEMAIL_OPTIONS = Object.keys(VOICEMAIL_OPTION_DEFAULTS) as VoicemailOption[]

export const VOICEMAIL_OPTION_LABELS: Record<VoicemailOption, string> = {
  voicemailSkipPin: 'Skip PIN from same extension',
  voicemailSayCallerId: 'Play Caller ID',
  voicemailEnvelope: 'Play Envelope',
}
