import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { GlobalProvisionSettingsResponse, PhoneTransports, ProvisionSettings } from '@wisecall/types'

/**
 * Instance-wide (global) phone-provisioning settings.
 */
export function useGlobalProvisionSettings(opts?: { enabled?: boolean }) {
  return useQuery<GlobalProvisionSettingsResponse>({
    queryKey: ['global-provision-settings'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/yealink/global-provision-settings')
      return data.data
    },
    enabled: opts?.enabled !== false,
    retry: 1,
    retryDelay: 1000,
  })
}

export function useSaveGlobalProvisionSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { provisionSettings: Partial<ProvisionSettings> }) => {
      const { data } = await apiClient.patch('/api/v1/yealink/global-provision-settings', payload)
      return data.data as GlobalProvisionSettingsResponse
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['global-provision-settings'] })
      queryClient.invalidateQueries({ queryKey: ['phone-transports'] })
    },
  })
}

/** Each transport's port and the default for Auto, readable by any signed-in user. */
export function usePhoneTransports() {
  return useQuery<PhoneTransports>({
    queryKey: ['phone-transports'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/yealink/phone-transports')
      return data.data
    },
    staleTime: 5 * 60 * 1000,
  })
}
