'use client'

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { useTenantScope } from './use-tenant-scope'
import { buildApiUrl } from '@/lib/api-helpers'
import type { NumbersListResponse, PhoneNumberInput } from '@wisecall/types'

const BASE = '/api/v1/integrations/asterisk/numbers'

// Extensions show their direct number, routes their caller ID, and Inbound Routes the
// routes numbers create, all read from numbers.
function invalidateNumberViews(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ['numbers-list'] })
  queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] })
  queryClient.invalidateQueries({ queryKey: ['asterisk-outbound-routes'] })
  queryClient.invalidateQueries({ queryKey: ['asterisk-inbound-routes'] })
}

export function useNumbersList(options?: { enabled?: boolean }) {
  const scope = useTenantScope()

  return useQuery<NumbersListResponse>({
    queryKey: ['numbers-list', scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(BASE, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useCreateNumber() {
  const queryClient = useQueryClient()
  const scope = useTenantScope()

  return useMutation({
    mutationFn: async (params: PhoneNumberInput) => {
      const { data } = await apiClient.post(buildApiUrl(BASE, scope), params)
      return data as { data: unknown; warning?: string }
    },
    onSuccess: () => invalidateNumberViews(queryClient),
  })
}

export function useUpdateNumber() {
  const queryClient = useQueryClient()
  const scope = useTenantScope()

  return useMutation({
    mutationFn: async ({ id, params }: { id: string; params: PhoneNumberInput }) => {
      const { data } = await apiClient.put(buildApiUrl(`${BASE}/${id}`, scope), params)
      return data as { data: unknown; warning?: string }
    },
    onSuccess: () => invalidateNumberViews(queryClient),
  })
}

export function useDeleteNumber() {
  const queryClient = useQueryClient()
  const scope = useTenantScope()

  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.delete(buildApiUrl(`${BASE}/${id}`, scope))
      return data as { warning?: string }
    },
    onSuccess: () => invalidateNumberViews(queryClient),
  })
}
