import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { ProvisionSettings } from '@/types/interaction'

export interface GlobalProvisionSettingsResponse {
  provisionSettings: ProvisionSettings
}

/**
 * Instance-wide (global) phone-provisioning settings used by the Asterisk side.
 * The FreePBX side keeps using per-account settings (useAccountSettings).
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
    },
  })
}
