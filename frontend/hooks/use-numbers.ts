'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { buildApiUrl } from '@/lib/api-helpers'

const BASE = '/api/v1/integrations/asterisk/numbers'

/** Inbound destination a number can point at. 'none' leaves the number unassigned. */
export type NumberDestType = 'none' | 'extension' | 'hangup'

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
  destType: NumberDestType
  destValue: string
  description: string | null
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
  description?: string | null
  destType: NumberDestType
  destValue?: string | null
}

export function useNumbersList() {
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useQuery<NumbersListResponse>({
    queryKey: ['numbers-list', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(BASE, scope))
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
      const { data } = await apiClient.post(buildApiUrl(BASE, scope), params)
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['numbers-list'] })
      queryClient.invalidateQueries({ queryKey: ['asterisk-inbound-routes'] })
    },
  })
}

export function useUpdateNumber() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async ({ id, params }: { id: string; params: SaveNumberParams }) => {
      const { data } = await apiClient.put(buildApiUrl(`${BASE}/${id}`, scope), params)
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['numbers-list'] })
      queryClient.invalidateQueries({ queryKey: ['asterisk-inbound-routes'] })
    },
  })
}

export function useDeleteNumber() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.delete(buildApiUrl(`${BASE}/${id}`, scope))
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['numbers-list'] })
      queryClient.invalidateQueries({ queryKey: ['asterisk-inbound-routes'] })
    },
  })
}
