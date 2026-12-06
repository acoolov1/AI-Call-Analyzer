import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'

const base = (id: string) => `/api/v1/integrations/asterisk/servers/${id}/logs`

export interface ServerLogArchive {
  name: string
  sizeBytes: number | null
  mtime: number | null
}

export interface ServerLogEntry {
  key: string
  name: string
  kind: 'asterisk-file' | 'os-file' | 'journal'
  levels: string
  liveBytes: number | null
  totalBytes: number | null
  archives: ServerLogArchive[]
  mtime: number | null
}

export interface ServerLogDebug {
  enabled: boolean
  levels: string
}

export interface ServerLogRotation {
  present: boolean
  managed: boolean
  sizeMB: number | null
  keep: number | null
}

export interface ServerLogsResponse {
  logDir: string
  logDirSizeBytes: number | null
  logs: ServerLogEntry[]
  debug: ServerLogDebug
  rotation: ServerLogRotation
  alertBytes: number
}

/** The logs Asterisk is currently writing (+ a couple of OS logs) with live sizes. Lazy. */
export function useServerLogs(id: string, options?: { enabled?: boolean }) {
  return useQuery<ServerLogsResponse>({
    queryKey: ['asterisk-server-logs', id],
    queryFn: async () => {
      const { data } = await apiClient.get(base(id))
      return data.data as ServerLogsResponse
    },
    enabled: options?.enabled ?? false,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Last 200 lines of one log (tail, never cat). Fires only when a log key is selected. */
export function useServerLogTail(id: string, key: string | null) {
  return useQuery<{ key: string; output: string }>({
    queryKey: ['asterisk-server-log-tail', id, key],
    queryFn: async () => {
      const { data } = await apiClient.get(`${base(id)}/tail`, { params: { key } })
      return data.data as { key: string; output: string }
    },
    enabled: !!key,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Toggle the opt-in full-debug channel; refreshes the logs list on success. */
export function useSetServerDebugLogging(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const { data } = await apiClient.post(`${base(id)}/debug`, { enabled })
      return data.data as ServerLogDebug
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['asterisk-server-logs', id] }),
  })
}

/** Write the managed logrotate policy (size cap + kept copies); refreshes the logs list. */
export function useSetServerLogRotation(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { sizeMB: number; keep: number }) => {
      const { data } = await apiClient.put(`${base(id)}/rotation`, payload)
      return data.data as ServerLogRotation
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['asterisk-server-logs', id] }),
  })
}

/** Set the Logs-dot size alert threshold (GB); refreshes the logs list + the section-status dot. */
export function useSetServerLogAlert(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (gb: number) => {
      const { data } = await apiClient.put(`${base(id)}/alert`, { gb })
      return data.data as { alertBytes: number }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['asterisk-server-logs', id] })
      qc.invalidateQueries({ queryKey: ['asterisk-server-section-status', id] })
    },
  })
}
