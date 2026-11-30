'use client'

import { useQuery } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'

export interface VoicemailRecipientUser {
  id: string
  email: string
  firstName: string
  lastName: string
  role: 'super_admin' | 'admin' | 'account_owner' | 'account_admin' | 'user'
}

export function useVoicemailRecipientUsers(
  accountId?: string | null,
  options?: { enabled?: boolean }
) {
  return useQuery<VoicemailRecipientUser[]>({
    queryKey: ['voicemail', 'recipient-users', accountId || 'current'],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/voicemail/recipient-users', {
        accountId: accountId || null,
      })
      const { data } = await apiClient.get(url)
      return (data?.data || []) as VoicemailRecipientUser[]
    },
    enabled: options?.enabled ?? Boolean(accountId),
    staleTime: 60_000,
    retry: 1,
  })
}
