'use client'

import { useQuery } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { AdminSite } from '@wisecall/types'

export function useAdminSites(accountId: string | null, options?: { enabled?: boolean }) {
  return useQuery<AdminSite[]>({
    queryKey: ['admin', 'accounts', accountId, 'sites'],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID required')
      const { data } = await apiClient.get(`/api/v1/admin/accounts/${accountId}/sites`)
      return data.data
    },
    enabled: (options?.enabled ?? true) && !!accountId,
    retry: 1,
  })
}
