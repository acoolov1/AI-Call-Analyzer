import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { useAdminUser } from '@/contexts/AdminUserContext';
import { useUser } from './use-user';
import type { User } from '@wisecall/types';
import { isSuperAdmin } from '@/lib/permissions';

/**
 * Hook that fetches the currently selected user's data
 * If admin has selected another user, fetches that user's data
 * Otherwise, fetches the current logged-in user's data
 */
export function useSelectedUser() {
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const { data: currentUser } = useUser();
  const canImpersonate = isSuperAdmin(currentUser);
  const effectiveSelectedUserId = canImpersonate ? selectedUserId : null;
  const effectiveSelectedAccountId = canImpersonate ? selectedAccountId : null;
  
  return useQuery<User>({
    queryKey: ['user', effectiveSelectedAccountId || effectiveSelectedUserId || 'current'],
    queryFn: async () => {
      try {
        const url = effectiveSelectedAccountId
          ? `/api/v1/user?accountId=${effectiveSelectedAccountId}`
          : effectiveSelectedUserId
            ? `/api/v1/user?userId=${effectiveSelectedUserId}`
            : '/api/v1/user';
        const { data } = await apiClient.get(url);
        return data.data;
      } catch (error: any) {
        console.error('Error fetching selected user:', error.response?.data || error.message);
        throw error;
      }
    },
    retry: 1,
    retryDelay: 1000,
  });
}

