import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useAdminScope } from './use-admin-scope'
import type {
  AsteriskInboundRoute,
  AsteriskInboundRoutesResponse,
  AsteriskInboundRouteInput,
} from '@/lib/asterisk'

const BASE = '/api/v1/integrations/asterisk/inbound-routes'

/** List the current account's Asterisk inbound routes (and its tenant identity). */
export function useAsteriskInboundRoutes(options?: { enabled?: boolean }) {
  const scope = useAdminScope()
  return useQuery<AsteriskInboundRoutesResponse>({
    queryKey: ['asterisk-inbound-routes', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(BASE, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useCreateAsteriskInboundRoute() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (payload: AsteriskInboundRouteInput) => {
      const { data } = await apiClient.post(buildApiUrl(BASE, scope), payload)
      return data as { data: AsteriskInboundRoute; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-inbound-routes'] }),
  })
}

export function useUpdateAsteriskInboundRoute() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AsteriskInboundRouteInput }) => {
      const { data } = await apiClient.patch(buildApiUrl(`${BASE}/${id}`, scope), input)
      return data as { data: AsteriskInboundRoute; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-inbound-routes'] }),
  })
}

export function useDeleteAsteriskInboundRoute() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.delete(buildApiUrl(`${BASE}/${id}`, scope))
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-inbound-routes'] }),
  })
}
