'use client'

import type { ReactNode } from 'react'
import AppSidebar from './AppSidebar'
import ShellFrame from './ShellFrame'

/**
 * Shell for the end-user app (home, call history, voicemail, account settings). People who
 * lose access are signed out by the API client, so there is no inactive state to render here.
 */
export default function AppShell({ children }: { children: ReactNode }) {
  return <ShellFrame sidebar={<AppSidebar />}>{children}</ShellFrame>
}
