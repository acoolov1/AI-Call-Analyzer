// Shared app vocabulary: the lists and rules both the backend and the frontend run on.
// Files here are plain runtime TypeScript (no enums, explicit `.ts` imports) so the backend
// can load them directly with Node.

export * from './roles.ts'
export * from './permissions.ts'
export * from './extensions.ts'
export * from './devices.ts'
export * from './numbers.ts'
export * from './destinations.ts'
export * from './ring-groups.ts'
export * from './voicemail.ts'
export * from './sip-transports.ts'
