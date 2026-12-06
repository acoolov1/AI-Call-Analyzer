// Calls and dashboard summaries.

export type HomeRecentCall = {
  id: string
  occurredAt: string | null
  direction: string
  directionLabel: string
  disposition: string
  callerName: string | null
  callerNumber: string | null
  calleeName: string | null
  calleeNumber: string | null
  answeredExtension: string | null
  title: string
  subtitle: string
  durationSeconds: number
}

export type AccountHomeMember = {
  id: string
  fullName: string
  email: string
  isOnline: boolean
}

export type InteractionKpis = {
  bookingsToday: number
  cancelationsToday: number
  rescheduledToday: number
  issuesToday: number
  urgentTopicsToday: number
}

export type AccountHomeSummary = {
  viewType: 'account'
  role: 'account_owner' | 'account_admin'
  context: {
    accountId: string | null
    accountName: string | null
    viewedUserId: string | null
    viewedUserName: string
    timeZone: string
  }
  kpis: {
    extensionsTotal: number
    extensionsOnline: number
    newVoicemails: number
    callsToday: number
    missedCallsToday: number
  }
  interactionKpis: InteractionKpis | null
  recentCalls: HomeRecentCall[]
  secondary: {
    teamMembers: AccountHomeMember[]
  }
  warnings: string[]
}

export type UserHomeSummary = {
  viewType: 'user'
  role: 'user'
  context: {
    accountId: string | null
    accountName: string | null
    viewedUserId: string | null
    viewedUserName: string
    timeZone: string
  }
  kpis: {
    myExtension: string | null
    myExtensionCount: number
    myCallsToday: number
    myMissedCallsToday: number
    myNewVoicemails: number
  }
  interactionKpis: InteractionKpis | null
  recentCalls: HomeRecentCall[]
  secondary: {
    teamMembers: AccountHomeMember[]
  }
  warnings: string[]
}

export type EmptyHomeSummary = {
  viewType: 'empty'
  role: string
  context: null
  message: string
  warnings: string[]
}

export type HomeSummary = AccountHomeSummary | UserHomeSummary | EmptyHomeSummary
