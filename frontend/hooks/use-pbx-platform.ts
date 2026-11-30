import { useQuery } from '@tanstack/react-query'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useAdminScope } from './use-admin-scope'

export type PbxPlatform = 'freepbx' | 'asterisk'

/**
 * The PBX platform of the CURRENTLY-SELECTED account (honors admin impersonation scope).
 *
 * `useUser()` fetches the logged-in user with no scope, so its `pbxPlatform` always reflects
 * the admin's OWN account — wrong when a super-admin is viewing another account. This hook
 * re-reads `/api/v1/user` WITH the admin scope (userId/accountId), so the backend resolves
 * the selected account's platform. For a regular (non-impersonating) user the scope is their
 * own account, so it returns their platform. Used to branch the Extensions page.
 */
export function useResolvedPbxPlatform() {
  const scope = useAdminScope()
  return useQuery<PbxPlatform>({
    queryKey: ['pbx-platform', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const { data } = await apiClient.get(buildApiUrl('/api/v1/user', scope))
      return ((data?.data?.pbxPlatform as PbxPlatform) || 'freepbx')
    },
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}
