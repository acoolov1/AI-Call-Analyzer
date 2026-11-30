import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { buildApiUrl } from '@/lib/api-helpers'

export interface PbxSystemInfo {
  cpu: string
  memory: string
  disk: string
  loadAverage: string
  asteriskVersion: string
  freepbxVersion: string
  systemUptime: string
  lastReload: string
  activeChannels: number
  activeCalls: number
  callsProcessed: number
  extensions: {
    online: number
    total: number
  }
}

export interface Fail2banJail {
  name: string
  currentlyBanned: number
  totalBanned: number
  currentlyFailed: number
}

export interface ListeningService {
  proto: string
  address: string
  process: string
}

export interface PbxFirewallInfo {
  firewallStatus: string
  fail2banStatus: string
  openPorts: string[]
  jails: Fail2banJail[]
  banned: BannedIp[]
  totalBanned: number
  trustedIps: string[]
  listeningServices: ListeningService[]
}

export function usePbxSystem() {
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useQuery<PbxSystemInfo>({
    queryKey: ['pbx-system', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-system', scope)
      const { data } = await apiClient.get(url)
      return data.data
    },
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function usePbxFirewall() {
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useQuery<PbxFirewallInfo>({
    queryKey: ['pbx-firewall', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall', scope)
      const { data } = await apiClient.get(url)
      return data.data
    },
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export interface FirewallNetwork {
  network: string
  zone: string
  description: string
}

export function useFirewallNetworks() {
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useQuery<FirewallNetwork[]>({
    queryKey: ['pbx-firewall-networks', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/networks', scope)
      const { data } = await apiClient.get(url)
      return data.data
    },
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useAddFirewallNetwork() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (params: { network: string; zone: string; description?: string }) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/networks', scope)
      const { data } = await apiClient.post(url, params)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall-networks'] })
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall'] })
    },
  })
}

export function useUpdateFirewallNetwork() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (params: { network: string; zone: string; description?: string }) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/networks', scope)
      const { data } = await apiClient.put(url, params)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall-networks'] })
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall'] })
    },
  })
}

export function useRemoveFirewallNetwork() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (network: string) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/networks', scope)
      const { data } = await apiClient.delete(url, { data: { network } })
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall-networks'] })
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall'] })
    },
  })
}

// --- Firewall Services ---

export interface FirewallService {
  id: string
  name: string
  zones: string[]
  defzones: string[]
  noreject: boolean
  descr: string
}

export function useFirewallServices() {
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useQuery<FirewallService[]>({
    queryKey: ['pbx-firewall-services', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/services', scope)
      const { data } = await apiClient.get(url)
      return data.data
    },
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useUpdateFirewallServices() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (services: Record<string, string[]>) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/services', scope)
      const { data } = await apiClient.put(url, { services })
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall-services'] })
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall'] })
    },
  })
}

// --- Intrusion Detection ---

export interface BannedIp {
  ip: string
  jail: string
}

export interface IntrusionDetectionInfo {
  status: string
  bantime: string
  maxretry: string
  findtime: string
  whitelist: string
  whitelistMode?: 'legacy' | 'synced'
  effectiveWhitelist?: string
  banned: BannedIp[]
  totalBanned: number
  jails: string[]
}

export function useIntrusionDetection() {
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useQuery<IntrusionDetectionInfo>({
    queryKey: ['pbx-intrusion-detection', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/intrusion-detection', scope)
      const { data } = await apiClient.get(url)
      return data.data
    },
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useUpdateIntrusionDetection() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (params: { bantime?: string; maxretry?: string; findtime?: string; whitelist?: string }) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/intrusion-detection', scope)
      const { data } = await apiClient.put(url, params)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pbx-intrusion-detection'] })
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall'] })
    },
  })
}

export function useStopFail2ban() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/intrusion-detection/stop', scope)
      const { data } = await apiClient.post(url)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pbx-intrusion-detection'] })
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall'] })
    },
  })
}

export function useRestartFail2ban() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/intrusion-detection/restart', scope)
      const { data } = await apiClient.post(url)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pbx-intrusion-detection'] })
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall'] })
    },
  })
}

export function useUnbanIp() {
  const queryClient = useQueryClient()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const scope = { userId: selectedUserId, accountId: selectedAccountId }

  return useMutation({
    mutationFn: async (ip: string) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/pbx-firewall/intrusion-detection/unban', scope)
      const { data } = await apiClient.post(url, { ip })
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pbx-intrusion-detection'] })
      queryClient.invalidateQueries({ queryKey: ['pbx-firewall'] })
    },
  })
}
