import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { FirewallStatus, FirewallWhitelistPayload } from '@wisecall/types'

const BASE = '/api/v1/admin/firewall'

/** Read the current ufw status (grouped into whitelist / open ports / other). */
export function useFirewallStatus(options?: { enabled?: boolean }) {
  return useQuery<FirewallStatus>({
    queryKey: ['firewall-status'],
    queryFn: async () => {
      const { data } = await apiClient.get(BASE)
      return data as FirewallStatus
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/**
 * Add or remove an IP whitelist rule. Scope 'all' allows every port from the IP; scope 'port'
 * restricts it to a single port/proto (e.g. SSH on 22/tcp). An optional description is stored
 * as the ufw rule comment.
 */
export function useFirewallWhitelist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: FirewallWhitelistPayload) => {
      const { data } = await apiClient.post(`${BASE}/whitelist`, payload)
      return data as FirewallStatus
    },
    onSuccess: (data) => qc.setQueryData(['firewall-status'], data),
  })
}

/** Open or close an individual port (from anywhere). Protected ports cannot be closed. */
export function useFirewallPort() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: {
      port: number
      proto: 'tcp' | 'udp' | 'both'
      action: 'open' | 'close'
    }) => {
      const { data } = await apiClient.post(`${BASE}/port`, payload)
      return data as FirewallStatus
    },
    onSuccess: (data) => qc.setQueryData(['firewall-status'], data),
  })
}
