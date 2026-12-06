// Shared, user-facing copy for the "this viewer has no extension assigned yet" state.
// A regular user with no extension (or no voicemail-enabled extension) attached should
// see ONE consistent, self-explanatory message across the dashboard, call history, and
// voicemail pages — instead of several different (and misleading) empty-state strings
// like "No call records found for the selected filters" or "...or not synced yet".

// Dashboard banner: covers both calls and voicemail at once.
export const NO_EXTENSION_BANNER_MESSAGE =
  'No extension is assigned to you yet. Your calls and voicemail will appear here once an admin assigns you an extension.'

// Call history (page + dashboard recent calls).
export const NO_EXTENSION_MESSAGE =
  'No extension is assigned to you yet. Your call history will appear here once an admin assigns you an extension.'

// Voicemail (page + dashboard voicemail widget). Voicemail needs a voicemail-enabled
// extension specifically, so the wording is slightly different.
export const NO_VOICEMAIL_EXTENSION_MESSAGE =
  'No voicemail-enabled extension is assigned to you yet. Your voicemail will appear here once an admin assigns you one.'
