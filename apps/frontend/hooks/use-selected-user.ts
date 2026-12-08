import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { apiErrorMessage } from '@/lib/api-errors';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';
import type { User } from '@wisecall/types';

/**
 * The user whose data the page shows: in the console's tenant view, the managed account's
 * primary user; everywhere else, the logged-in user.
 */
export function useSelectedUser() {
  const scope = useAdminScope();

  return useQuery<User>({
    queryKey: ['user', scope.accountId || 'current'],
    queryFn: async () => {
      try {
        const { data } = await apiClient.get(buildApiUrl('/api/v1/user', scope));
        return data.data;
      } catch (error) {
        console.error('Error fetching selected user:', apiErrorMessage(error));
        throw error;
      }
    },
    retry: 1,
    retryDelay: 1000,
  });
}
