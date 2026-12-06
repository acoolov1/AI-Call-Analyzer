'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { User } from './use-user'

export type AdminMemberRole = 'account_owner' | 'account_admin' | 'user'

export interface MemberExtension {
  id: string
  extNumber: string
  name: string
}

export interface MemberDevice {
  id: string
  mac: string
  make: string
  model: string
}

export interface AdminMember {
  id: string
  email: string
  role: AdminMemberRole
  status: string
  canUseApp: boolean
  firstName: string
  lastName: string
  timezone: string
  accountId: string | null
  siteId: string | null
  siteName: string
  callCount: number
  extensions: MemberExtension[]
  devices: MemberDevice[]
  portalInviteState: 'not_invited' | 'invited_pending' | 'accepted'
  portalInvitation: {
    id: string
    userId: string
    accountId: string | null
    email: string
    sendCount: number
    lastSentAt: string | null
    acceptedAt: string | null
    expiresAt: string | null
    createdByUserId: string | null
    createdAt: string | null
    updatedAt: string | null
    inviteState: 'not_invited' | 'invited_pending' | 'accepted'
  } | null
  createdAt: string | null
  updatedAt: string | null
}

export interface CreateAdminMemberPayload {
  email?: string
  firstName?: string
  lastName?: string
  role: AdminMemberRole
  siteId?: string | null
  timezone?: string
  canUseApp?: boolean
}

export interface UpdateAdminMemberPayload {
  email?: string
  firstName?: string
  lastName?: string
  timezone?: string
  role?: AdminMemberRole
  status?: string
  siteId?: string | null
  canUseApp?: boolean
}

export function useAdminMembers(accountId: string | null, options?: { enabled?: boolean }) {
  return useQuery<AdminMember[]>({
    queryKey: ['admin', 'accounts', accountId, 'members'],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID required')
      const { data } = await apiClient.get(`/api/v1/admin/accounts/${accountId}/members`)
      return data.data
    },
    enabled: (options?.enabled ?? true) && !!accountId,
    retry: 1,
  })
}

export function usePrimaryAccountMembers(accountId: string | null, options?: { enabled?: boolean }) {
  return useQuery<AdminMember[]>({
    queryKey: ['admin', 'accounts', accountId, 'primary-members'],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID required')
      const { data } = await apiClient.get(`/api/v1/admin/accounts/${accountId}/primary-members`)
      return data.data
    },
    enabled: (options?.enabled ?? true) && !!accountId,
    retry: 1,
  })
}

export function useCreateAdminMember(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: CreateAdminMemberPayload) => {
      const { data } = await apiClient.post(`/api/v1/admin/accounts/${accountId}/members`, payload)
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'members'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}

export function useUpdateAdminMember(accountId: string, userId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: UpdateAdminMemberPayload) => {
      const { data } = await apiClient.patch(`/api/v1/admin/accounts/${accountId}/members/${userId}`, payload)
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'members'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'detail'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}

export function useDeleteAdminMember(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await apiClient.delete(`/api/v1/admin/accounts/${accountId}/members/${userId}`)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'members'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}

export function useTransferAdminOwnership(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (newOwnerUserId: string) => {
      const { data } = await apiClient.post(`/api/v1/admin/accounts/${accountId}/transfer-ownership`, {
        newOwnerUserId,
      })
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'members'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'detail'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}

export function useSendAdminMemberPortalInvite(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await apiClient.post(`/api/v1/admin/accounts/${accountId}/members/${userId}/send-portal-invite`)
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'members'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts', accountId, 'detail'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
  })
}
