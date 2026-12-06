import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { buildApiUrl } from '@/lib/api-helpers'
import type { DevicesListResponse, CreateDeviceParams, UpdateDeviceParams } from '@wisecall/types'

export function useDevicesList(options?: { enabled?: boolean }) {
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useQuery<DevicesListResponse>({
    queryKey: ['devices-list', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/devices', scope)
      const { data } = await apiClient.get(url)
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useCreateDevice() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (params: CreateDeviceParams) => {
      const url = buildApiUrl('/api/v1/devices', scope)
      const { data } = await apiClient.post(url, params)
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices-list'] })
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] })
    },
  })
}

export function useUpdateDevice() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (params: UpdateDeviceParams) => {
      const url = buildApiUrl(`/api/v1/devices/${params.deviceId}`, scope)
      const { deviceId, ...rest } = params
      const { data } = await apiClient.patch(url, rest)
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices-list'] })
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] })
    },
  })
}

export function useDeleteDevice() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (deviceId: string) => {
      const url = buildApiUrl(`/api/v1/devices/${deviceId}`, scope)
      const { data } = await apiClient.delete(url)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices-list'] })
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] })
    },
  })
}

export async function downloadDeviceConfig(
  deviceId: string,
  scope?: { userId?: string | null; accountId?: string | null }
) {
  const url = buildApiUrl(`/api/v1/devices/${deviceId}/download`, scope)
  const response = await apiClient.get(url, { responseType: 'blob' })
  return response
}

