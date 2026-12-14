'use client'

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useTenantScope } from './use-tenant-scope'
import type { RingGroup, RingGroupInput, RingGroupsListResponse } from '@wisecall/types'

const BASE = '/api/v1/integrations/asterisk/ring-groups'

// Numbers and Inbound Routes can send calls to a group, and show its name.
function invalidateRingGroupViews(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ['ring-groups'] })
  queryClient.invalidateQueries({ queryKey: ['numbers-list'] })
  queryClient.invalidateQueries({ queryKey: ['asterisk-inbound-routes'] })
}

export function useRingGroups(options?: { enabled?: boolean }) {
  const scope = useTenantScope()

  return useQuery<RingGroupsListResponse>({
    queryKey: ['ring-groups', scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(BASE, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useCreateRingGroup() {
  const queryClient = useQueryClient()
  const scope = useTenantScope()

  return useMutation({
    mutationFn: async (params: RingGroupInput) => {
      const { data } = await apiClient.post(buildApiUrl(BASE, scope), params)
      return data as { data: RingGroup; warning?: string }
    },
    onSuccess: () => invalidateRingGroupViews(queryClient),
  })
}

export function useUpdateRingGroup() {
  const queryClient = useQueryClient()
  const scope = useTenantScope()

  return useMutation({
    mutationFn: async ({ id, params }: { id: string; params: RingGroupInput }) => {
      const { data } = await apiClient.put(buildApiUrl(`${BASE}/${id}`, scope), params)
      return data as { data: RingGroup; warning?: string }
    },
    onSuccess: () => invalidateRingGroupViews(queryClient),
  })
}

export function useDeleteRingGroup() {
  const queryClient = useQueryClient()
  const scope = useTenantScope()

  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.delete(buildApiUrl(`${BASE}/${id}`, scope))
      return data as { warning?: string }
    },
    onSuccess: () => invalidateRingGroupViews(queryClient),
  })
}
