import { useQuery } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'

export interface HealthSnapshot {
  account_id: string
  account_name: string
  data: {
    ssh_host?: string
    cpu?: string
    memory?: string
    disk?: string
    loadAverage?: string
    asteriskVersion?: string
    freepbxVersion?: string
    systemUptime?: string
    lastReload?: string
    activeChannels?: number
    activeCalls?: number
    callsProcessed?: number
    extensions?: { online: number; total: number }
    firewallStatus?: string
    fail2banStatus?: string
    openPorts?: string[]
    jails?: { name: string; currentlyBanned: number; totalBanned: number; currentlyFailed: number }[]
    trustedIps?: string[]
    listeningServices?: { proto: string; address: string; process: string }[]
  } | null
  status: 'ok' | 'error'
  error_message: string | null
  checked_at: string
  owner_user_id: string | null
  owner_email: string | null
  freepbx_enabled: boolean
}

export function useHealthSnapshots() {
  return useQuery<HealthSnapshot[]>({
    queryKey: ['health-snapshots'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/health-snapshots')
      return data.snapshots || []
    },
    retry: 1,
  })
}
