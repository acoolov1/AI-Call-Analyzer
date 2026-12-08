import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { PermissionMatrix, UserOverride } from '@wisecall/types'

/**
 * Fetch the current user's effective permissions (role defaults + their overrides in the active account).
 * Returns an array of permission key strings, e.g. ['home.view', 'interactions.view', ...].
 */
export function useMyPermissions(options?: { enabled?: boolean }) {
  return useQuery<string[]>({
    queryKey: ['user', 'permissions'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/user/permissions')
      return data.data
    },
    enabled: options?.enabled ?? true,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  })
}

/**
 * Check if the current user has a specific permission.
 * Usage: const perms = useMyPermissions(); hasPermission(perms.data, 'interactions.view')
 */
export function hasPermission(permissions: string[] | undefined, key: string): boolean {
  if (!permissions) return false
  return permissions.includes(key)
}

export function usePermissionsCatalog(options?: { enabled?: boolean }) {
  return useQuery<PermissionMatrix>({
    queryKey: ['admin', 'permissions'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/permissions')
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

export function useSaveRolePermissions() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ role, permissionIds }: { role: string; permissionIds: string[] }) => {
      const { data } = await apiClient.put(`/api/v1/admin/permissions/roles/${role}`, {
        permissionIds,
      })
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'permissions'] })
    },
  })
}

/** A member's permission overrides in one account. */
export function useMemberOverrides(accountId: string, userId: string | null, options?: { enabled?: boolean }) {
  return useQuery<UserOverride[]>({
    queryKey: ['admin', 'permissions', 'member-overrides', accountId, userId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/api/v1/admin/accounts/${accountId}/members/${userId}/overrides`)
      return data.data
    },
    enabled: (options?.enabled ?? true) && !!accountId && !!userId,
    retry: 1,
  })
}

export function useSaveMemberOverrides(accountId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      userId,
      overrides,
    }: {
      userId: string
      overrides: Array<{ permissionId: string; granted: boolean | null }>
    }) => {
      const { data } = await apiClient.put(
        `/api/v1/admin/accounts/${accountId}/members/${userId}/overrides`,
        { overrides }
      )
      return data.data
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ['admin', 'permissions', 'member-overrides', accountId, variables.userId],
      })
    },
  })
}
