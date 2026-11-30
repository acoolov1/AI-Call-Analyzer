import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'

export interface EmailIntegrationStatus {
  configured: boolean
  missingEnvVars: string[]
  redirectUri: string
  requiredScopes: string[]
  connected: boolean
  connectedEmail: string | null
  scopes: string[]
  missingScopes: string[]
  connectedByUserId: string | null
  createdAt: string | null
  updatedAt: string | null
}

export function useEmailIntegration(options?: { enabled?: boolean }) {
  return useQuery<EmailIntegrationStatus>({
    queryKey: ['email-integration'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/integrations/email')
      return data.data
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  })
}

export function useTestEmail() {
  return useMutation({
    mutationFn: async ({ to }: { to: string }) => {
      const { data } = await apiClient.post('/api/v1/integrations/email/test', { to })
      return data.data
    },
  })
}

export function useDisconnectEmail() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async () => {
      const { data } = await apiClient.delete('/api/v1/integrations/email')
      return data.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['email-integration'] })
    },
  })
}
