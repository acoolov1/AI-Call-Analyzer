import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'

export interface PermissionEntry {
  id: string
  key: string
  description: string
  category: 'client' | 'admin'
  createdAt?: string
}

export interface PermissionMatrix {
  permissions: PermissionEntry[]
  rolePermissions: Record<string, string[]>
}

export interface UserOverride {
  permissionId: string
  key: string
  description: string
  category: 'client' | 'admin'
  granted: boolean
}

/**
 * Fetch the current authenticated user's effective permissions (role defaults + user overrides merged).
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

export function useUserOverrides(userId: string | null, options?: { enabled?: boolean }) {
  return useQuery<UserOverride[]>({
    queryKey: ['admin', 'permissions', 'user-overrides', userId],
    queryFn: async () => {
      if (!userId) throw new Error('userId is required')
      const { data } = await apiClient.get(`/api/v1/admin/permissions/users/${userId}/overrides`)
      return data.data
    },
    enabled: (options?.enabled ?? true) && !!userId,
    retry: 1,
  })
}

export function useSaveUserOverrides() {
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
        `/api/v1/admin/permissions/users/${userId}/overrides`,
        { overrides }
      )
      return data.data
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ['admin', 'permissions', 'user-overrides', variables.userId],
      })
    },
  })
}
