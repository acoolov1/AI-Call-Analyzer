import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { BoxFirewallStatus, BoxFirewallWhitelistPayload, BoxFirewallPortPayload } from '@wisecall/types'

const base = (id: string) => `/api/v1/integrations/asterisk/servers/${id}/firewall`
const key = (id: string) => ['asterisk-server-firewall', id]

/** Read a box's live ufw status over SSH (grouped into whitelist / open ports / other). */
export function useServerFirewall(id: string, options?: { enabled?: boolean }) {
  return useQuery<BoxFirewallStatus>({
    queryKey: key(id),
    queryFn: async () => {
      const { data } = await apiClient.get(base(id))
      return data.data as BoxFirewallStatus
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Add/remove an IP whitelist on the box (all ports or a single port/proto, optional note). */
export function useServerFirewallWhitelist(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: BoxFirewallWhitelistPayload) => {
      const { data } = await apiClient.post(`${base(id)}/whitelist`, payload)
      return data.data as BoxFirewallStatus
    },
    onSuccess: (data) => qc.setQueryData(key(id), data),
  })
}

/** Read-only: raw `PROTO ADDRESS:PORT PROCESS` listing of every listening socket on the box. */
export function useServerListeningPorts(id: string, options?: { enabled?: boolean }) {
  return useQuery<{ output: string }>({
    queryKey: ['asterisk-server-listening-ports', id],
    queryFn: async () => {
      const { data } = await apiClient.get(`${base(id)}/listening-ports`)
      return data.data as { output: string }
    },
    enabled: options?.enabled ?? false,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Open/close a public port on the box. Control-plane ports cannot be closed. */
export function useServerFirewallPort(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: BoxFirewallPortPayload) => {
      const { data } = await apiClient.post(`${base(id)}/port`, payload)
      return data.data as BoxFirewallStatus
    },
    onSuccess: (data) => qc.setQueryData(key(id), data),
  })
}
