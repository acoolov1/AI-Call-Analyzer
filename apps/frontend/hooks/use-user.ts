import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { apiErrorMessage } from '@/lib/api-errors';
import { getActiveAccountId, setActiveAccountId } from '@/lib/active-account';
import type { User } from '@wisecall/types';

// The signed-in user, in this tab's account.
export function useUser() {
  const query = useQuery<User>({
    queryKey: ['user'],
    queryFn: async () => {
      try {
        const { data } = await apiClient.get('/api/v1/user');
        const user: User = data.data;
        // Pin a fresh tab to the account it landed in, so later default changes made in other
        // tabs don't move it.
        if (!user.platformRole && user.accountId && !getActiveAccountId()) {
          setActiveAccountId(user.accountId);
        }
        return user;
      } catch (error) {
        console.error('Error fetching user:', apiErrorMessage(error));
        throw error;
      }
    },
    retry: 1,
    retryDelay: 1000,
  });

  return {
    ...query,
    mutate: query.refetch,
  };
}
