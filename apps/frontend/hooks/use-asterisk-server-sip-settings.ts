import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { AsteriskSipSettings, AsteriskSipSettingsView } from '@wisecall/types'

const base = (id: string) => `/api/v1/integrations/asterisk/servers/${id}/sip-settings`

/** Saved SIP settings plus what the box is running. Lazy: reads the box over SSH. */
export function useServerSipSettings(id: string, options?: { enabled?: boolean }) {
  return useQuery<AsteriskSipSettingsView>({
    queryKey: ['asterisk-server-sip-settings', id],
    queryFn: async () => {
      const { data } = await apiClient.get(base(id))
      return data.data as AsteriskSipSettingsView
    },
    enabled: options?.enabled ?? false,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Save and apply; transport changes need confirmRestart (Asterisk restarts). */
export function useApplyServerSipSettings(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: AsteriskSipSettings & { confirmRestart?: boolean }) => {
      const { data } = await apiClient.put(base(id), payload)
      return data.data as AsteriskSipSettingsView
    },
    onSuccess: (view) => {
      qc.setQueryData(['asterisk-server-sip-settings', id], view)
      qc.invalidateQueries({ queryKey: ['asterisk-server-section-status', id] })
      qc.invalidateQueries({ queryKey: ['asterisk-servers'] })
    },
  })
}
