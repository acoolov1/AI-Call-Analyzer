import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { AsteriskServer, AsteriskServerInput, AsteriskHealthSnapshot, AsteriskDnsVerifyResult, AsteriskIssueCertResult } from '@wisecall/types'

const BASE = '/api/v1/integrations/asterisk/servers'

/** List the Asterisk server fleet (with tenant counts). Fleet management is global.
 * While any server is provisioning, poll every few seconds so progress updates live. */
export function useAsteriskServers(options?: { enabled?: boolean }) {
  return useQuery<AsteriskServer[]>({
    queryKey: ['asterisk-servers'],
    queryFn: async () => {
      const { data } = await apiClient.get(BASE)
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      const servers = query.state.data as AsteriskServer[] | undefined
      const anyProvisioning = servers?.some((s) => s.status === 'provisioning')
      return anyProvisioning ? 5000 : false
    },
  })
}

export function useCreateAsteriskServer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: AsteriskServerInput) => {
      const { data } = await apiClient.post(BASE, payload)
      return data.data as AsteriskServer
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-servers'] }),
  })
}

export function useUpdateAsteriskServer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<AsteriskServerInput> }) => {
      const { data } = await apiClient.patch(`${BASE}/${id}`, patch)
      return data.data as AsteriskServer
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-servers'] }),
  })
}

export function useSetServerSignups() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { data } = await apiClient.put(`${BASE}/${id}/signups`, { enabled })
      return data.data as AsteriskServer
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-servers'] }),
  })
}

export function useDeleteAsteriskServer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.delete(`${BASE}/${id}`)
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-servers'] }),
  })
}

export function useCheckAsteriskServerHealth() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.get(`${BASE}/${id}/health`)
      return data.data as AsteriskHealthSnapshot
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-servers'] }),
  })
}

export function useProvisionAsteriskServer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      // Returns 202 immediately; progress is tracked via the polling list query.
      const { data } = await apiClient.post(`${BASE}/${id}/provision`)
      return data.data as { status: string; serverId: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-servers'] }),
  })
}

/** Check whether a node FQDN resolves to the box (gates the Issue Cert button). */
export function useVerifyServerDns() {
  return useMutation({
    mutationFn: async ({ id, fqdn }: { id: string; fqdn: string }) => {
      const { data } = await apiClient.post(`${BASE}/${id}/tls/verify-dns`, { fqdn })
      return data.data as AsteriskDnsVerifyResult
    },
  })
}

/** Issue + install a Let's Encrypt cert for the node FQDN (ARI then runs over TLS). */
export function useIssueServerCert() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, fqdn, email }: { id: string; fqdn: string; email?: string }) => {
      const { data } = await apiClient.post(`${BASE}/${id}/tls/issue`, { fqdn, email })
      return data.data as AsteriskIssueCertResult
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-servers'] }),
  })
}
