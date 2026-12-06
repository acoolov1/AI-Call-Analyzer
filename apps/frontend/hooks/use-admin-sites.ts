'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { AdminSite, AdminSitePayload } from '@wisecall/types'

export function useAdminSites(accountId: string | null, options?: { enabled?: boolean }) {
  return useQuery<AdminSite[]>({
    queryKey: ['admin', 'accounts', accountId, 'sites'],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID required')
      const { data } = await apiClient.get(`/api/v1/admin/accounts/${accountId}/sites`)
      return data.data
    },
    enabled: (options?.enabled ?? true) && !!accountId,
    retry: 1,
  })
}

export function useCreateAdminSite(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: AdminSitePayload) => {
      const { data } = await apiClient.post(`/api/v1/admin/accounts/${accountId}/sites`, payload)
      return data.data as AdminSite
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'sites'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'detail'] })
    },
  })
}

export function useUpdateAdminSite(siteId: string, accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: Partial<AdminSitePayload>) => {
      const { data } = await apiClient.patch(`/api/v1/admin/sites/${siteId}`, payload)
      return data.data as AdminSite
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'sites'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'detail'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'members'] })
    },
  })
}
