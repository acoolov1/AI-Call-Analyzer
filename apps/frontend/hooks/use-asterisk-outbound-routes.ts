import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useAdminScope } from './use-admin-scope'
import type {
  AsteriskOutboundRoute,
  AsteriskOutboundRoutesResponse,
  AsteriskOutboundRouteInput,
} from '@/lib/asterisk'

const BASE = '/api/v1/integrations/asterisk/outbound-routes'

/** List the current account's Asterisk outbound routes (and its tenant identity). */
export function useAsteriskOutboundRoutes(options?: { enabled?: boolean }) {
  const scope = useAdminScope()
  return useQuery<AsteriskOutboundRoutesResponse>({
    queryKey: ['asterisk-outbound-routes', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(BASE, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useCreateAsteriskOutboundRoute() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (payload: AsteriskOutboundRouteInput) => {
      const { data } = await apiClient.post(buildApiUrl(BASE, scope), payload)
      return data as { data: AsteriskOutboundRoute; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-outbound-routes'] }),
  })
}

export function useUpdateAsteriskOutboundRoute() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AsteriskOutboundRouteInput }) => {
      const { data } = await apiClient.patch(buildApiUrl(`${BASE}/${id}`, scope), input)
      return data as { data: AsteriskOutboundRoute; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-outbound-routes'] }),
  })
}

export function useDeleteAsteriskOutboundRoute() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.delete(buildApiUrl(`${BASE}/${id}`, scope))
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-outbound-routes'] }),
  })
}
