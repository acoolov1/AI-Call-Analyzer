import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import type { SignupSettings } from '@wisecall/types'

const QUERY_KEY = ['admin', 'signup-settings']

/**
 * Public (unauthenticated) check used by the login and sign-up pages. Uses plain fetch so no
 * session is required. The backend enforces the switch regardless of what the UI shows.
 */
export function useSignupStatus() {
  return useQuery<SignupSettings>({
    queryKey: ['public', 'signup-status'],
    queryFn: async () => {
      const response = await fetch('/api/v1/public/auth/signup-status')
      if (!response.ok) throw new Error('Failed to load sign-up status')
      return (await response.json()).data
    },
    retry: 1,
  })
}

/** Instance-wide public sign-up switch (super admin only). */
export function useSignupSettings(opts?: { enabled?: boolean }) {
  return useQuery<SignupSettings>({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/signup-settings')
      return data.data
    },
    enabled: opts?.enabled ?? true,
    retry: 1,
  })
}

export function useUpdateSignupSettings() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (signupsEnabled: boolean) => {
      const { data } = await apiClient.patch('/api/v1/admin/signup-settings', { signupsEnabled })
      return data.data as SignupSettings
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(QUERY_KEY, saved)
    },
  })
}
