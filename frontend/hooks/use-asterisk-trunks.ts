import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useAdminScope } from './use-admin-scope'
import type {
  AsteriskTrunk,
  AsteriskTrunksResponse,
  AsteriskTrunkInput,
  AsteriskTrunkSecretReveal,
  AsteriskTrunkStatusMap,
} from '@/lib/asterisk'

const BASE = '/api/v1/integrations/asterisk/trunks'

/** List the current account's Asterisk trunks (and its tenant identity). */
export function useAsteriskTrunks(options?: { enabled?: boolean }) {
  const scope = useAdminScope()
  return useQuery<AsteriskTrunksResponse>({
    queryKey: ['asterisk-trunks', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(BASE, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Poll live reachability (online/offline) for the tenant's trunks. */
export function useAsteriskTrunkStatuses(options?: { enabled?: boolean }) {
  const scope = useAdminScope()
  return useQuery<AsteriskTrunkStatusMap>({
    queryKey: ['asterisk-trunk-status', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(`${BASE}/status`, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
    refetchInterval: 15000,
  })
}

export function useCreateAsteriskTrunk() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (payload: AsteriskTrunkInput) => {
      const { data } = await apiClient.post(buildApiUrl(BASE, scope), payload)
      return data as { data: AsteriskTrunk; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-trunks'] }),
  })
}

export function useUpdateAsteriskTrunk() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AsteriskTrunkInput }) => {
      const { data } = await apiClient.patch(buildApiUrl(`${BASE}/${id}`, scope), input)
      return data as { data: AsteriskTrunk; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-trunks'] }),
  })
}

export function useDeleteAsteriskTrunk() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.delete(buildApiUrl(`${BASE}/${id}`, scope))
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-trunks'] }),
  })
}

/** Reveal a trunk's decrypted auth username + password (on demand, permission-gated). */
export function useRevealAsteriskTrunkSecret() {
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (id: string): Promise<AsteriskTrunkSecretReveal> => {
      const { data } = await apiClient.get(buildApiUrl(`${BASE}/${id}/secret`, scope))
      return data.data as AsteriskTrunkSecretReveal
    },
  })
}
