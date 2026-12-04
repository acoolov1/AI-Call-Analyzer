import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useAdminScope } from './use-admin-scope'
import type { AsteriskExtension, AsteriskExtensionsResponse, AsteriskExtensionInput, AsteriskExtensionUpdateInput, AsteriskSecretReveal, AsteriskExtensionStatusMap, AsteriskAddDeviceInput, AsteriskMyWebphone } from '@/lib/asterisk'

const BASE = '/api/v1/integrations/asterisk/extensions'

/**
 * Whether the CURRENT user owns a webphone-enabled Asterisk extension. Drives the top-left
 * sidebar launcher for Asterisk accounts (parity with FreePBX useMyWebphone). Auth-only;
 * resolved on the backend by assigned_user_id.
 */
export function useMyAsteriskWebphone(options?: { enabled?: boolean }) {
  const scope = useAdminScope()
  return useQuery<AsteriskMyWebphone>({
    queryKey: ['my-asterisk-webphone', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl('/api/v1/integrations/asterisk/webphone/me', scope))
      return (data?.data as AsteriskMyWebphone) || { enabled: false }
    },
    enabled: options?.enabled ?? true,
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export interface AsteriskWebphoneGlobalConfig {
  wsPath: string
  signalingWssUrl: string
  stunUrls: string[]
  turnConfigured: boolean
  turnUrl: string
  rtpStart: number
  rtpEnd: number
  proxyPublicIp: string
}

/** Global (platform) webphone infrastructure, read-only. Secrets are never returned. */
export function useWebphoneGlobalConfig(options?: { enabled?: boolean }) {
  return useQuery<AsteriskWebphoneGlobalConfig>({
    queryKey: ['asterisk-webphone-config'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/integrations/asterisk/webphone/config')
      return data.data
    },
    enabled: options?.enabled ?? true,
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

/** Poll live registration status (online/offline) for the tenant's extensions. */
export function useAsteriskExtensionStatuses(options?: { enabled?: boolean }) {
  const scope = useAdminScope()
  return useQuery<AsteriskExtensionStatusMap>({
    queryKey: ['asterisk-extension-status', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(`${BASE}/status`, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
    refetchInterval: 12000,
  })
}

/** List the current account's Asterisk extensions (and its tenant identity). */
export function useAsteriskExtensions(options?: { enabled?: boolean }) {
  const scope = useAdminScope()
  return useQuery<AsteriskExtensionsResponse>({
    queryKey: ['asterisk-extensions', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl(BASE, scope))
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useCreateAsteriskExtension() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (payload: AsteriskExtensionInput) => {
      const { data } = await apiClient.post(buildApiUrl(BASE, scope), payload)
      return data as { data: AsteriskExtension; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] }),
  })
}

/** Edit an existing extension (FreePBX edit form: type, owner, name, voicemail, transport). */
export function useUpdateAsteriskExtension() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AsteriskExtensionUpdateInput }) => {
      const { data } = await apiClient.patch(buildApiUrl(`${BASE}/${id}`, scope), input)
      return data as { data: AsteriskExtension; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] }),
  })
}

export function useDeleteAsteriskExtension() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.delete(buildApiUrl(`${BASE}/${id}`, scope))
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] }),
  })
}

/** Reveal an extension's decrypted SIP secret (on demand, permission-gated). */
export function useRevealAsteriskSecret() {
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (id: string): Promise<AsteriskSecretReveal> => {
      const { data } = await apiClient.get(buildApiUrl(`${BASE}/${id}/secret`, scope))
      return data.data as AsteriskSecretReveal
    },
  })
}

/** Generate a new SIP secret and re-apply the tenant config. */
export function useRegenerateAsteriskSecret() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (id: string): Promise<{ data: AsteriskSecretReveal; warning?: string }> => {
      const { data } = await apiClient.post(buildApiUrl(`${BASE}/${id}/regenerate-secret`, scope), {})
      return data as { data: AsteriskSecretReveal; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] }),
  })
}

/** Add an additional SIP device to an extension (VitalPBX multi-device model). */
export function useAddAsteriskDevice() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async ({ extId, input }: { extId: string; input: AsteriskAddDeviceInput }) => {
      const { data } = await apiClient.post(buildApiUrl(`${BASE}/${extId}/devices`, scope), input)
      return data as { data: { sipUsername: string }; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] }),
  })
}

/** Remove a (non-primary) device from an extension. */
export function useRemoveAsteriskDevice() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async ({ extId, deviceId }: { extId: string; deviceId: string }) => {
      const { data } = await apiClient.delete(buildApiUrl(`${BASE}/${extId}/devices/${deviceId}`, scope))
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] }),
  })
}

/** Reveal a single device's decrypted SIP secret. */
export function useRevealAsteriskDeviceSecret() {
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async ({ extId, deviceId }: { extId: string; deviceId: string }): Promise<AsteriskSecretReveal> => {
      const { data } = await apiClient.get(buildApiUrl(`${BASE}/${extId}/devices/${deviceId}/secret`, scope))
      return data.data as AsteriskSecretReveal
    },
  })
}

/** Regenerate a single device's SIP secret and re-apply the tenant config. */
export function useRegenerateAsteriskDeviceSecret() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async ({ extId, deviceId }: { extId: string; deviceId: string }): Promise<{ data: AsteriskSecretReveal; warning?: string }> => {
      const { data } = await apiClient.post(buildApiUrl(`${BASE}/${extId}/devices/${deviceId}/regenerate-secret`, scope), {})
      return data as { data: AsteriskSecretReveal; warning?: string }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] }),
  })
}

/** Enable the browser webphone for an extension (ensures its "<base>-wp" WebRTC device). */
export function useEnableAsteriskWebphone() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.post(buildApiUrl(`${BASE}/${id}/webphone/enable`, scope), {})
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] }),
  })
}

/** Disable the browser webphone for an extension (removes its "<base>-wp" device). */
export function useDisableAsteriskWebphone() {
  const queryClient = useQueryClient()
  const scope = useAdminScope()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.post(buildApiUrl(`${BASE}/${id}/webphone/disable`, scope), {})
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['asterisk-extensions'] }),
  })
}

/**
 * Open the shared SIP.js dialer for an extension's webphone in a popup. The dialer fetches
 * its credentials from the Asterisk credentials endpoint (src=asterisk&extId=<id>), carrying
 * the current admin scope so it resolves to the right tenant.
 */
export function launchAsteriskWebphone(extensionId: string, scope: { userId?: string | null; accountId?: string | null }) {
  const params = new URLSearchParams({ src: 'asterisk', extId: extensionId })
  if (scope.userId) params.set('userId', scope.userId)
  if (scope.accountId) params.set('accountId', scope.accountId)
  window.open(`/webphone?${params.toString()}`, `asterisk-webphone-${extensionId}`, 'width=420,height=680,noopener,noreferrer')
}
