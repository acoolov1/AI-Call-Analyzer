'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'

export interface AdminAccount {
  id: string
  name: string
  slug: string
  status: string
  billingEmail: string
  phone: string
  addressLine1: string
  addressLine2: string
  city: string
  state: string
  postalCode: string
  country: string
  subscriptionTier: string
  pbxPlatform: 'freepbx' | 'asterisk'
  memberCount: number
  siteCount: number
  callCount: number
  pbxEnabled: boolean
  pbxHost: string
  owner: {
    id: string
    email: string
    firstName: string
    lastName: string
  } | null
  primarySite: {
    id: string
    name: string
    timezone: string
  } | null
  createdAt: string | null
  updatedAt: string | null
}

export interface CreateAdminAccountPayload {
  account: {
    name: string
    status?: string
    billingEmail?: string
    phone?: string
    addressLine1?: string
    addressLine2?: string
    city?: string
    state?: string
    postalCode?: string
    country?: string
    subscriptionTier?: string
    pbxPlatform?: 'freepbx' | 'asterisk'
  }
  site: {
    name: string
    timezone?: string
    addressLine1?: string
    addressLine2?: string
    city?: string
    state?: string
    postalCode?: string
    country?: string
  }
  // When account.pbxPlatform is 'asterisk', optionally pin the Asterisk server to provision
  // the tenant on. Omit to let the backend auto-pick a server with capacity.
  serverId?: string | null
}

export interface UpdateAdminAccountPayload extends Partial<CreateAdminAccountPayload['account']> {
  status?: string
}

export function useAdminAccounts(search: string, options?: { enabled?: boolean }) {
  return useQuery<AdminAccount[]>({
    queryKey: ['admin', 'accounts', search],
    queryFn: async () => {
      const params = search.trim() ? { params: { search: search.trim() } } : undefined
      const { data } = await apiClient.get('/api/v1/admin/accounts', params)
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

export function useAdminAccount(accountId: string | null, options?: { enabled?: boolean }) {
  return useQuery<AdminAccount>({
    queryKey: ['admin', 'accounts', accountId, 'detail'],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID required')
      const { data } = await apiClient.get(`/api/v1/admin/accounts/${accountId}`)
      return data.data
    },
    enabled: (options?.enabled ?? true) && !!accountId,
    retry: 1,
  })
}

export function useCreateAdminAccount() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: CreateAdminAccountPayload) => {
      const { data } = await apiClient.post('/api/v1/admin/accounts', payload)
      // Carry any provisioning warning (e.g. Asterisk tenant failed) alongside the account.
      return { ...(data.data as AdminAccount), warning: data.warning as string | undefined }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}

export function useUpdateAdminAccount(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: UpdateAdminAccountPayload) => {
      const { data } = await apiClient.patch(`/api/v1/admin/accounts/${accountId}`, payload)
      return data.data as AdminAccount
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'detail'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}

export function useDeactivateAdminAccount(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async () => {
      const { data } = await apiClient.post(`/api/v1/admin/accounts/${accountId}/deactivate`)
      return data.data as AdminAccount
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'detail'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}

export function useReactivateAdminAccount(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async () => {
      const { data } = await apiClient.post(`/api/v1/admin/accounts/${accountId}/reactivate`)
      return data.data as AdminAccount
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'detail'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}

export function useDeleteAdminAccount(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async () => {
      const { data } = await apiClient.delete(`/api/v1/admin/accounts/${accountId}`)
      return data.data as {
        accountId: string
        accountName: string
        deletedCounts: Record<string, number>
        deletedMemberCount: number
        authWarnings: Array<{ userId: string; email: string; message: string }>
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}
