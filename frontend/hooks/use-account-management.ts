'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import type { AdminAccount } from './use-admin-accounts'
import type {
  AdminMember,
  CreateAdminMemberPayload,
  UpdateAdminMemberPayload,
} from './use-admin-members'
import type { AdminSite, AdminSitePayload } from './use-admin-sites'
import type { User } from './use-user'

function scopedUrl(path: string, accountId?: string | null) {
  return buildApiUrl(path, { accountId: accountId || null })
}

export function useAccountProfile(accountId?: string | null, options?: { enabled?: boolean }) {
  const key = accountId || 'current'

  return useQuery<AdminAccount>({
    queryKey: ['account', 'profile', key],
    queryFn: async () => {
      const { data } = await apiClient.get(scopedUrl('/api/v1/account/profile', accountId))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

export function useUpdateAccountProfile(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (payload: Partial<AdminAccount>) => {
      const { data } = await apiClient.patch(scopedUrl('/api/v1/account/profile', accountId), payload)
      return data.data as AdminAccount
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'profile', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useAccountSites(accountId?: string | null, options?: { enabled?: boolean }) {
  const key = accountId || 'current'

  return useQuery<AdminSite[]>({
    queryKey: ['account', 'sites', key],
    queryFn: async () => {
      const { data } = await apiClient.get(scopedUrl('/api/v1/account/sites', accountId))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

export function useCreateAccountSite(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (payload: AdminSitePayload) => {
      const { data } = await apiClient.post(scopedUrl('/api/v1/account/sites', accountId), payload)
      return data.data as AdminSite
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'profile', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'sites', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'members', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useUpdateAccountSite(siteId: string, accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (payload: Partial<AdminSitePayload>) => {
      const { data } = await apiClient.patch(scopedUrl(`/api/v1/account/sites/${siteId}`, accountId), payload)
      return data.data as AdminSite
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'profile', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'sites', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'members', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useDeleteAccountSite(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (siteId: string) => {
      const { data } = await apiClient.delete(scopedUrl(`/api/v1/account/sites/${siteId}`, accountId))
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'profile', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'sites', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'members', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useAccountMembers(accountId?: string | null, options?: { enabled?: boolean }) {
  const key = accountId || 'current'

  return useQuery<AdminMember[]>({
    queryKey: ['account', 'members', key],
    queryFn: async () => {
      const { data } = await apiClient.get(scopedUrl('/api/v1/account/members', accountId))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

export function useCreateAccountMember(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (payload: CreateAdminMemberPayload) => {
      const { data } = await apiClient.post(scopedUrl('/api/v1/account/members', accountId), payload)
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'profile', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'members', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useUpdateAccountMember(userId: string, accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (payload: UpdateAdminMemberPayload) => {
      const { data } = await apiClient.patch(scopedUrl(`/api/v1/account/members/${userId}`, accountId), payload)
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'profile', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'members', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useDeleteAccountMember(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await apiClient.delete(scopedUrl(`/api/v1/account/members/${userId}`, accountId))
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'profile', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'members', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useTransferAccountOwnership(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (newOwnerUserId: string) => {
      const { data } = await apiClient.post(scopedUrl('/api/v1/account/transfer-ownership', accountId), {
        newOwnerUserId,
      })
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'profile', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'members', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useSendAccountMemberPortalInvite(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await apiClient.post(scopedUrl(`/api/v1/account/members/${userId}/send-portal-invite`, accountId))
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'members', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useAccountPrimaryMembers(accountId?: string | null, options?: { enabled?: boolean }) {
  const key = accountId || 'current'

  return useQuery<AdminMember[]>({
    queryKey: ['account', 'primary-members', key],
    queryFn: async () => {
      const { data } = await apiClient.get(scopedUrl('/api/v1/account/users', accountId))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

export function useAccountUserSites(accountId?: string | null, options?: { enabled?: boolean }) {
  const key = accountId || 'current'

  return useQuery<AdminSite[]>({
    queryKey: ['account', 'user-sites', key],
    queryFn: async () => {
      const { data } = await apiClient.get(scopedUrl('/api/v1/account/users/sites', accountId))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

export function useCreateAccountUser(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (payload: CreateAdminMemberPayload) => {
      const { data } = await apiClient.post(scopedUrl('/api/v1/account/users', accountId), payload)
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'primary-members', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'user-sites', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useUpdateAccountUser(userId: string, accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (payload: UpdateAdminMemberPayload) => {
      const { data } = await apiClient.patch(scopedUrl(`/api/v1/account/users/${userId}`, accountId), payload)
      return data.data as User
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'primary-members', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'user-sites', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}

export function useDeleteAccountUser(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await apiClient.delete(scopedUrl(`/api/v1/account/users/${userId}`, accountId))
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account', 'primary-members', key] })
      queryClient.invalidateQueries({ queryKey: ['account', 'user-sites', key] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })
}
