'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import type { AccountMember, AdminAccount, AdminSite, AdminSitePayload, CreateAccountMemberPayload, CreateAccountMemberResult, UpdateAccountMemberPayload } from '@wisecall/types'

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

  return useQuery<AccountMember[]>({
    queryKey: ['account', 'members', key],
    queryFn: async () => {
      const { data } = await apiClient.get(scopedUrl('/api/v1/account/members', accountId))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

/** Sites a member can be assigned to (users.view; independent of the Sites settings permission). */
export function useAccountMemberSites(accountId?: string | null, options?: { enabled?: boolean }) {
  const key = accountId || 'current'

  return useQuery<AdminSite[]>({
    queryKey: ['account', 'member-sites', key],
    queryFn: async () => {
      const { data } = await apiClient.get(scopedUrl('/api/v1/account/members/sites', accountId))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

function useInvalidateMembers(accountId?: string | null) {
  const queryClient = useQueryClient()
  const key = accountId || 'current'
  return () => {
    queryClient.invalidateQueries({ queryKey: ['account', 'members', key] })
    queryClient.invalidateQueries({ queryKey: ['account', 'profile', key] })
    queryClient.invalidateQueries({ queryKey: ['user'] })
  }
}

export function useCreateAccountMember(accountId?: string | null) {
  const invalidate = useInvalidateMembers(accountId)

  return useMutation({
    mutationFn: async (payload: CreateAccountMemberPayload): Promise<CreateAccountMemberResult> => {
      const { data } = await apiClient.post(scopedUrl('/api/v1/account/members', accountId), payload)
      return { member: data.data as AccountMember, addedExistingUser: data.addedExistingUser === true }
    },
    onSuccess: invalidate,
  })
}

export function useUpdateAccountMember(userId: string, accountId?: string | null) {
  const invalidate = useInvalidateMembers(accountId)

  return useMutation({
    mutationFn: async (payload: UpdateAccountMemberPayload) => {
      const { data } = await apiClient.patch(scopedUrl(`/api/v1/account/members/${userId}`, accountId), payload)
      return { member: data.data as AccountMember, warning: data.warning as string | undefined }
    },
    onSuccess: invalidate,
  })
}

export function useDeleteAccountMember(accountId?: string | null) {
  const invalidate = useInvalidateMembers(accountId)

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await apiClient.delete(scopedUrl(`/api/v1/account/members/${userId}`, accountId))
      return data
    },
    onSuccess: invalidate,
  })
}

export function useTransferAccountOwnership(accountId?: string | null) {
  const invalidate = useInvalidateMembers(accountId)

  return useMutation({
    mutationFn: async (newOwnerUserId: string) => {
      const { data } = await apiClient.post(scopedUrl('/api/v1/account/transfer-ownership', accountId), {
        newOwnerUserId,
      })
      return data.data as AccountMember
    },
    onSuccess: invalidate,
  })
}

export function useSendAccountMemberPortalInvite(accountId?: string | null) {
  const invalidate = useInvalidateMembers(accountId)

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await apiClient.post(scopedUrl(`/api/v1/account/members/${userId}/send-portal-invite`, accountId))
      return data.data as AccountMember
    },
    onSuccess: invalidate,
  })
}
