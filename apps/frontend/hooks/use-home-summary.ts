'use client'

import { useQuery } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { useAdminScope } from './use-admin-scope'
import { buildApiUrl } from '@/lib/api-helpers'
import type { HomeSummary } from '@wisecall/types'

export function useHomeSummary(enabled: boolean = true) {
  const scope = useAdminScope()

  return useQuery<HomeSummary>({
    queryKey: ['home-summary', scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/home/summary', scope)
      const { data } = await apiClient.get(url)
      return data.data
    },
    enabled,
    refetchOnWindowFocus: false,
    retry: 1,
  })
}
