import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import type { AccountMembership, AccountRole, AdminUser, AdminUserAccountSite, MemberStatus, PlatformRole, User } from '@wisecall/types';

/** Customer users across accounts (console Users page). */
export function useCustomerUsers(options?: { enabled?: boolean }) {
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

export function useUserDetails(userId: string | null) {
  return useQuery<User>({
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
  return useQuery<AccountMembership[]>({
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
      role: AccountRole;
      isDefault?: boolean;
    }) => {
      const { data } = await apiClient.put(`/api/v1/admin/users/${userId}/memberships`, payload);
      return { membership: data.data as AccountMembership, warning: data.warning as string | undefined };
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

/** Activate or deactivate a customer user in every account they belong to. */
export function useUpdateUserStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ userId, status }: { userId: string; status: MemberStatus }) => {
      const { data } = await apiClient.patch(`/api/v1/admin/users/${userId}/status`, { status });
      return data.data as User;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', variables.userId] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', variables.userId, 'memberships'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'accounts'] });
    },
  });
}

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

/** Platform staff (console Admins page). */
export function useStaff(options?: { enabled?: boolean }) {
  return useQuery<AdminUser[]>({
    queryKey: ['admin', 'staff'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/staff');
      return data.data;
    },
    enabled: options?.enabled ?? true,
    retry: 1,
  });
}

export function useCreateStaff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { email: string; password: string; role: PlatformRole }) => {
      const { data } = await apiClient.post('/api/v1/admin/staff', payload);
      return data.data as User;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'staff'] }),
  });
}

export function useUpdateStaffStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, status }: { userId: string; status: MemberStatus }) => {
      const { data } = await apiClient.patch(`/api/v1/admin/staff/${userId}/status`, { status });
      return data.data as User;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'staff'] }),
  });
}

export function useDeleteStaff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await apiClient.delete(`/api/v1/admin/staff/${userId}`);
      return data.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'staff'] }),
  });
}
