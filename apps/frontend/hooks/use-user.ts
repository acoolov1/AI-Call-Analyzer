import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { apiErrorMessage } from '@/lib/api-errors';
import type { User } from '@wisecall/types';

// Fetch current user information
export function useUser() {
  const query = useQuery<User>({
    queryKey: ['user'],
    queryFn: async () => {
      try {
        const { data } = await apiClient.get('/api/v1/user');
        return data.data;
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

