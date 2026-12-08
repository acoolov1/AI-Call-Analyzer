'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useUser } from '@/hooks/use-user'
import { isAdmin } from '@/lib/permissions'

/** Platform staff land in the console; everyone else lands on their home page. */
export default function RootPage() {
  const router = useRouter()
  const { status } = useSession()
  const { data: currentUser, isError } = useUser()

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
    else if (currentUser) router.replace(isAdmin(currentUser) ? '/console/accounts' : '/home')
    else if (isError) router.replace('/home')
  }, [status, currentUser, isError, router])

  return null
}
