'use client'

import { useMemo } from 'react'
import { useAdminUser } from '@/contexts/AdminUserContext'

export type AdminScope = {
  userId?: string | null
  accountId?: string | null
}

export function useAdminScope(): AdminScope {
  const { selectedUserId, selectedAccountId } = useAdminUser()

  return useMemo(() => ({
    userId: selectedUserId,
    accountId: selectedAccountId,
  }), [selectedUserId, selectedAccountId])
}
