import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { buildApiUrl } from '@/lib/api-helpers'

export interface LineKeyConfig {
  type: 'line' | 'blf' | 'disabled'
  label?: string
  value?: string
  account?: number
}

export interface DeviceAssignment {
  extNumber: string
  accountIndex: number
  extName?: string | null
}

export interface AtaPort {
  port: number
  ext_number: string
  type: string
  password: string
  name: string
  notes: string
}

export interface Device {
  id: string
  userId: string | null
  accountId: string | null
  siteId: string | null
  type: 'phone' | 'ata'
  make: string | null
  label: string | null
  mac: string
  model: string | null
  webLogin: string | null
  sipDomain?: string | null
  sipPort: number | null
  transportType: number | null
  webPassword: string | null
  lineKeys: LineKeyConfig[]
  ataPorts: AtaPort[] | null
  autoDialPorts: string | null
  assignments?: DeviceAssignment[]
  assignedExtensions?: string[]
  lastProvision?: null | {
    status: string
    remoteIp: string
    createdAt: string
    extensions: string[]
  }
  createdAt: string | null
  updatedAt: string | null
}

export interface DevicesListResponse {
  totalCount: number
  devices: Device[]
}

export interface CreateDeviceParams {
  siteId?: string
  type?: 'phone' | 'ata'
  make?: string
  label?: string
  mac: string
  model?: string
  webLogin?: string
  sipDomain?: string | null
  sipPort?: number | null
  transportType?: number | null
  webPassword?: string
  lineKeys?: LineKeyConfig[]
  ataPorts?: AtaPort[]
  autoDialPorts?: string | null
  assignedExtensions?: string[]
  assignments?: DeviceAssignment[]
}

export interface UpdateDeviceParams extends Partial<CreateDeviceParams> {
  deviceId: string
}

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

