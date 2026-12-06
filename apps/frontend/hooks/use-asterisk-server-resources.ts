import { useQuery } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { ServerResources, ServerProcess } from '@wisecall/types'

const base = (id: string) => `/api/v1/integrations/asterisk/servers/${id}/resources`

/** OS resource snapshot (load/memory/disk/uptime). Lazy — one cheap SSH call, no polling. */
export function useServerResources(id: string, options?: { enabled?: boolean }) {
  return useQuery<ServerResources>({
    queryKey: ['asterisk-server-resources', id],
    queryFn: async () => {
      const { data } = await apiClient.get(base(id))
      return data.data as ServerResources
    },
    enabled: options?.enabled ?? false,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Top processes by CPU and by memory. Fires only when the processes button is expanded. */
export function useServerProcesses(id: string, options?: { enabled?: boolean }) {
  return useQuery<{ byCpu: ServerProcess[]; byMem: ServerProcess[] }>({
    queryKey: ['asterisk-server-processes', id],
    queryFn: async () => {
      const { data } = await apiClient.get(`${base(id)}/processes`)
      return data.data as { byCpu: ServerProcess[]; byMem: ServerProcess[] }
    },
    enabled: options?.enabled ?? false,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}
