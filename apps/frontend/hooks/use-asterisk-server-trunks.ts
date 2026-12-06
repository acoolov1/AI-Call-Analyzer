import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type {
  AsteriskTrunk,
  AsteriskTrunkInput,
  AsteriskTrunkSecretReveal,
  AsteriskTrunkStatusMap,
} from '@/lib/asterisk'

/**
 * Box-level SYSTEM trunks for an Asterisk server (shared SIP provider lines usable by any
 * tenant on that box). Admin-only (asterisk_servers.manage), so these call the server-scoped
 * endpoints directly — no account scoping, mirroring use-asterisk-firewall.
 */

export interface ServerTrunksResponse {
  server: { id: string; name: string }
  trunks: AsteriskTrunk[]
}

const base = (id: string) => `/api/v1/integrations/asterisk/servers/${id}/trunks`
const key = (id: string) => ['asterisk-server-trunks', id]

/** List a box's system trunks. Lazy via `enabled` so the card only loads when expanded. */
export function useServerTrunks(id: string, options?: { enabled?: boolean }) {
  return useQuery<ServerTrunksResponse>({
    queryKey: key(id),
    queryFn: async () => {
      const { data } = await apiClient.get(base(id))
      return data.data as ServerTrunksResponse
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Poll live reachability (online/offline) for the box's system trunks. */
export function useServerTrunkStatuses(id: string, options?: { enabled?: boolean }) {
  return useQuery<AsteriskTrunkStatusMap>({
    queryKey: ['asterisk-server-trunk-status', id],
    queryFn: async () => {
      const { data } = await apiClient.get(`${base(id)}/status`)
      return data.data as AsteriskTrunkStatusMap
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useCreateServerTrunk(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: AsteriskTrunkInput) => {
      const { data } = await apiClient.post(base(id), payload)
      return data as { data: AsteriskTrunk; warning?: string }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key(id) }),
  })
}

export function useUpdateServerTrunk(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ trunkId, input }: { trunkId: string; input: AsteriskTrunkInput }) => {
      const { data } = await apiClient.patch(`${base(id)}/${trunkId}`, input)
      return data as { data: AsteriskTrunk; warning?: string }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key(id) }),
  })
}

export function useDeleteServerTrunk(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (trunkId: string) => {
      const { data } = await apiClient.delete(`${base(id)}/${trunkId}`)
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key(id) }),
  })
}

/** Reveal a system trunk's decrypted auth username + password (on demand, permission-gated). */
export function useRevealServerTrunkSecret(id: string) {
  return useMutation({
    mutationFn: async (trunkId: string): Promise<AsteriskTrunkSecretReveal> => {
      const { data } = await apiClient.get(`${base(id)}/${trunkId}/secret`)
      return data.data as AsteriskTrunkSecretReveal
    },
  })
}
