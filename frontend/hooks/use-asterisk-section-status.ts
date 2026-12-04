import { useQuery } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'

/** Aggregated, cheap per-server status that drives the collapsed section dots on the card. */
export interface ServerSectionStatus {
  timezone: string | null
  firewall: { active: boolean }
  fail2ban: { active: boolean }
  logs: { state: 'on' | 'warn' | 'off' }
  trunks: { enabledTotal: number; online: number; state: 'on' | 'warn' | 'off' | 'none' }
}

/**
 * One request per server (React Query dedupes the Firewall/Fail2ban/Trunks cards that share
 * this key), fetched once on mount — no polling. The backend does a single SSH probe for
 * firewall + fail2ban and one AMI read for trunks.
 */
export function useServerSectionStatus(id: string, options?: { enabled?: boolean }) {
  return useQuery<ServerSectionStatus>({
    queryKey: ['asterisk-server-section-status', id],
    queryFn: async () => {
      const { data } = await apiClient.get(`/api/v1/integrations/asterisk/servers/${id}/section-status`)
      return data.data as ServerSectionStatus
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}
