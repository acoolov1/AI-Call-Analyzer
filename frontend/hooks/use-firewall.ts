import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'

export interface FirewallWhitelistEntry {
  ip: string
  comment: string
}

export interface FirewallPortEntry {
  port: number
  proto: 'tcp' | 'udp' | 'both'
  protected: boolean
  comment: string
}

export interface FirewallOtherRule {
  to: string
  action: string
  direction: string
  from: string
  comment: string
}

export interface FirewallStatus {
  active: boolean
  defaults: { incoming: string | null; outgoing: string | null }
  logging: string | null
  whitelist: FirewallWhitelistEntry[]
  ports: FirewallPortEntry[]
  other: FirewallOtherRule[]
  protectedPorts: number[]
  sshGraceSeconds: number
}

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

/** Add or remove a full-IP whitelist (allow all ports from an IP/CIDR). */
export function useFirewallWhitelist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { ip: string; action: 'add' | 'remove' }) => {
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
