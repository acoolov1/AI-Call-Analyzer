'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { buildApiUrl } from '@/lib/api-helpers'

export interface PhoneNumberRecord {
  id: string
  accountId: string
  siteId: string | null
  siteName: string | null
  number: string
  normalizedNumber: string
  type: 'primary' | 'additional'
  isAssigned: boolean
  routeId: string | null
  description: string | null
  rawDestination: string | null
  destinationLabel: string | null
  createdAt: string | null
  updatedAt: string | null
}

export interface NumbersListResponse {
  totalCount: number
  numbers: PhoneNumberRecord[]
}

export interface SaveNumberParams {
  number: string
  type: 'primary' | 'additional'
  siteId?: string | null
  routeId?: string | null
  description?: string | null
  destination?: string | null
}

export function useNumbersList() {
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useQuery<NumbersListResponse>({
    queryKey: ['numbers-list', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/numbers', scope)
      const { data } = await apiClient.get(url)
      return data.data
    },
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useCreateNumber() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (params: SaveNumberParams) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/numbers', scope)
      const { data } = await apiClient.post(url, params)
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['numbers-list'] })
      queryClient.invalidateQueries({ queryKey: ['inbound-routes-list'] })
    },
  })
}

export function useUpdateNumber() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async ({ id, params }: { id: string; params: SaveNumberParams }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/numbers/${id}`, scope)
      const { data } = await apiClient.put(url, params)
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['numbers-list'] })
      queryClient.invalidateQueries({ queryKey: ['inbound-routes-list'] })
    },
  })
}

export function useDeleteNumber() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (id: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/numbers/${id}`, scope)
      const { data } = await apiClient.delete(url)
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['numbers-list'] })
      queryClient.invalidateQueries({ queryKey: ['inbound-routes-list'] })
    },
  })
}
