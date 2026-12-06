import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { BoxFail2banStatus, BoxFail2banUnbanPayload, BoxFail2banWhitelistPayload, BoxFail2banSettingsPayload } from '@wisecall/types'

const base = (id: string) => `/api/v1/integrations/asterisk/servers/${id}/fail2ban`
const key = (id: string) => ['asterisk-server-fail2ban', id]

/** Read a box's live fail2ban state over SSH (jail status, banned IPs, settings, trusted IPs). */
export function useServerFail2ban(id: string, options?: { enabled?: boolean }) {
  return useQuery<BoxFail2banStatus>({
    queryKey: key(id),
    queryFn: async () => {
      const { data } = await apiClient.get(base(id))
      return data.data as BoxFail2banStatus
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Unban a currently-banned IP on the box. */
export function useServerFail2banUnban(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: BoxFail2banUnbanPayload) => {
      const { data } = await apiClient.post(`${base(id)}/unban`, payload)
      return data.data as BoxFail2banStatus
    },
    onSuccess: (data) => qc.setQueryData(key(id), data),
  })
}

/** Add/remove a trusted IP (ignoreip). Control-plane/localhost IPs cannot be removed. */
export function useServerFail2banWhitelist(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: BoxFail2banWhitelistPayload) => {
      const { data } = await apiClient.post(`${base(id)}/whitelist`, payload)
      return data.data as BoxFail2banStatus
    },
    onSuccess: (data) => qc.setQueryData(key(id), data),
  })
}

/** Update the asterisk jail ban settings (bantime / findtime / maxretry). */
export function useServerFail2banSettings(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: BoxFail2banSettingsPayload) => {
      const { data } = await apiClient.post(`${base(id)}/settings`, payload)
      return data.data as BoxFail2banStatus
    },
    onSuccess: (data) => qc.setQueryData(key(id), data),
  })
}
