'use client'

import { useEffect, type ReactNode } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import ConsoleSidebar from './ConsoleSidebar'
import TenantSidebar from './TenantSidebar'
import ShellFrame from './ShellFrame'
import { TenantScopeProvider } from '@/contexts/TenantScopeContext'
import { useUser } from '@/hooks/use-user'
import { isAdmin } from '@/lib/permissions'

/**
 * Shell for the operator console. Only platform roles (super admin, admin) get in. Inside
 * /console/accounts/[accountId] every request is scoped to that account and the sidebar
 * switches to the account's own menu.
 */
export default function ConsoleShell({ children }: { children: ReactNode }) {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading } = useUser()
  const params = useParams<{ accountId?: string }>()
  const accountId = typeof params?.accountId === 'string' ? params.accountId : null
  const allowed = isAdmin(currentUser)

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
    else if (status === 'authenticated' && !isLoading && currentUser && !allowed) router.replace('/home')
  }, [status, isLoading, currentUser, allowed, router])

  if (!allowed) return null

  if (accountId) {
    return (
      <TenantScopeProvider accountId={accountId}>
        <ShellFrame sidebar={<TenantSidebar accountId={accountId} />}>{children}</ShellFrame>
      </TenantScopeProvider>
    )
  }

  return <ShellFrame sidebar={<ConsoleSidebar />}>{children}</ShellFrame>
}
