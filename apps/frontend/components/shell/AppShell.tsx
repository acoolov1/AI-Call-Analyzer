'use client'

import { useEffect, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import AppSidebar from './AppSidebar'
import ShellFrame from './ShellFrame'
import { useUser } from '@/hooks/use-user'
import { isAdmin } from '@/lib/permissions'

/**
 * Shell for the end-user app (home, call history, voicemail, account settings). It belongs to
 * customer members; platform staff work in the console and are sent there. People who lose
 * access are signed out by the API client, so there is no inactive state to render here.
 */
export default function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter()
  const { data: currentUser } = useUser()
  const isPlatformStaff = isAdmin(currentUser)

  useEffect(() => {
    if (isPlatformStaff) router.replace('/console/accounts')
  }, [isPlatformStaff, router])

  if (isPlatformStaff) return null

  return <ShellFrame sidebar={<AppSidebar />}>{children}</ShellFrame>
}
