import { useQuery } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useTenantScope } from './use-tenant-scope'
import type { AsteriskAvailableServer, AsteriskTenantContext } from '@wisecall/types'

const BASE = '/api/v1/integrations/asterisk'

export function useAsteriskTenant() {
  const scope = useTenantScope()
  return useQuery<AsteriskTenantContext>({
    queryKey: ['asterisk-tenant', scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(`${BASE}/tenant`, scope))
      return data.data as AsteriskTenantContext
    },
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Servers that could host a new tenant for this account. */
export function useAsteriskAvailableServers(options?: { enabled?: boolean }) {
  const scope = useTenantScope()
  return useQuery<AsteriskAvailableServer[]>({
    queryKey: ['asterisk-available-servers', scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(`${BASE}/available-servers`, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}
