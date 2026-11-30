import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useAdminScope } from './use-admin-scope'
import type { AsteriskTenant, AsteriskAvailableServer } from '@/lib/asterisk'

const BASE = '/api/v1/integrations/asterisk'

/** Current account's PBX platform + Asterisk tenant (tenant is null when none exists). */
export interface AsteriskTenantContext {
  pbxPlatform: 'freepbx' | 'asterisk'
  tenant: AsteriskTenant | null
}

export function useAsteriskTenant() {
  const scope = useAdminScope()
  return useQuery<AsteriskTenantContext>({
    queryKey: ['asterisk-tenant', scope.userId || null, scope.accountId || null],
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
  const scope = useAdminScope()
  return useQuery<AsteriskAvailableServer[]>({
    queryKey: ['asterisk-available-servers', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(`${BASE}/available-servers`, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/**
 * Provision (or retry provisioning) the current account's Asterisk tenant. Used by the
 * Asterisk Integration page for an asterisk-typed account whose tenant hasn't been created
 * yet (e.g. provisioning failed at account creation).
 */
export function useProvisionAsteriskTenant() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (payload: { serverId?: string | null; limits?: Record<string, unknown> }) => {
      const { data } = await apiClient.post(buildApiUrl(`${BASE}/connect`, scope), payload)
      return data.data as AsteriskTenant
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['asterisk-tenant'] })
      queryClient.invalidateQueries({ queryKey: ['asterisk-available-servers'] })
    },
  })
}
