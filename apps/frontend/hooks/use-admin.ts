import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import type { User, AdminUser, UserDetails, AdminUserMembership, AdminUserAccountSite } from '@wisecall/types';

// Fetch all users (admin only)
export function useAllUsers(options?: { enabled?: boolean }) {
  return useQuery<AdminUser[]>({
    queryKey: ['admin', 'users'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/users');
      return data.data;
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  });
}

// Fetch specific user details (admin only)
export function useUserDetails(userId: string | null) {
  return useQuery<UserDetails>({
    queryKey: ['admin', 'users', userId],
    queryFn: async () => {
      if (!userId) throw new Error('User ID required');
      const { data } = await apiClient.get(`/api/v1/admin/users/${userId}`);
      return data.data;
    },
    enabled: !!userId,
    retry: 1,
  });
}

export function useUserMemberships(userId: string | null, options?: { enabled?: boolean }) {
  return useQuery<AdminUserMembership[]>({
    queryKey: ['admin', 'users', userId, 'memberships'],
    queryFn: async () => {
      if (!userId) throw new Error('User ID required');
      const { data } = await apiClient.get(`/api/v1/admin/users/${userId}/memberships`);
      return data.data;
    },
    enabled: (options?.enabled ?? true) && !!userId,
    retry: 1,
  });
}

export function useUpsertUserMembership(userId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: {
      accountId: string;
      siteId?: string | null;
      role: AdminUserMembership['role'];
      isDefault?: boolean;
    }) => {
      const { data } = await apiClient.put(`/api/v1/admin/users/${userId}/memberships`, payload);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId, 'memberships'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] });
    },
  });
}

export function useRemoveUserMembership(userId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (accountId: string) => {
      const { data } = await apiClient.delete(`/api/v1/admin/users/${userId}/memberships/${accountId}`);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId, 'memberships'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] });
    },
  });
}

export function useAdminUserAccountSites(accountId: string | null, options?: { enabled?: boolean }) {
  return useQuery<AdminUserAccountSite[]>({
    queryKey: ['admin', 'accounts', accountId, 'sites-for-users'],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID required');
      const { data } = await apiClient.get(`/api/v1/admin/accounts/${accountId}/sites-for-users`);
      return data.data;
    },
    enabled: (options?.enabled ?? true) && !!accountId,
    retry: 1,
  });
}

// Update user role (admin only)
export function useUpdateUserRole() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: AdminUser['role'] }) => {
      const { data } = await apiClient.patch(
        `/api/v1/admin/users/${userId}/role`,
        { role }
      );
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
  });
}

export function useUpdateUserAccess() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      userId,
      canUseApp,
    }: {
      userId: string;
      canUseApp?: boolean;
    }) => {
      const { data } = await apiClient.patch(`/api/v1/admin/users/${userId}/access`, {
        ...(typeof canUseApp === 'boolean' ? { canUseApp } : {}),
      });
      return data.data;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', variables.userId] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', variables.userId, 'memberships'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] });
    },
  });
}

export function useCreateAdminUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: {
      email: string;
      password: string;
      role: AdminUser['role'];
      canUseApp: boolean;
    }) => {
      const { data } = await apiClient.post('/api/v1/admin/users', payload);
      return data.data as AdminUser;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] });
    },
  });
}

// Delete user (admin only)
export function useDeleteUser() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await apiClient.delete(`/api/v1/admin/users/${userId}`);
      return data.data;
    },
    onSuccess: (_data, userId) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId, 'memberships'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] });
    },
  });
}

// Fetch user calls (admin only)
export function useUserCalls(userId: string | null, options?: { limit?: number; offset?: number }) {
  return useQuery({
    queryKey: ['admin', 'users', userId, 'calls', options],
    queryFn: async () => {
      if (!userId) throw new Error('User ID required');
      const params = new URLSearchParams();
      if (options?.limit) params.append('limit', String(options.limit));
      if (options?.offset) params.append('offset', String(options.offset));
      
      const { data } = await apiClient.get(
        `/api/v1/admin/users/${userId}/interactions?${params.toString()}`
      );
      return data;
    },
    enabled: !!userId,
    retry: 1,
  });
}

