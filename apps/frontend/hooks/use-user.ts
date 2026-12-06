import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import type { OpenAISettings, ProvisionSettings, User } from '@wisecall/types';

// Fetch current user information
export function useUser() {
  const query = useQuery<User>({
    queryKey: ['user'],
    queryFn: async () => {
      try {
        const { data } = await apiClient.get('/api/v1/user');
        return data.data;
      } catch (error: any) {
        console.error('Error fetching user:', error.response?.data || error.message);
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

