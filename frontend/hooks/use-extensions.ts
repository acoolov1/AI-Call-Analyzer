import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { useAdminUser } from '@/contexts/AdminUserContext';
import { buildApiUrl } from '@/lib/api-helpers';

export interface Extension {
  extensionId: string;
  type: string;
  name: string | null;
  outboundCid: string;
  vmEnabled: boolean;
  vmPassword: string;
  extPassword: string;
  tech: string;
  dial: string;
  voicemailToEmail?: string | null;
  webphoneEnabled?: boolean;
  webphoneWebrtcExt?: string | null;
  webphoneStatus?: string | null;
  webphoneProvisionedAt?: string | null;
}

export interface AssignedUser {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  isPrimary: boolean;
}

export interface ExtensionOverview extends Extension {
  status: 'online' | 'offline' | string;
  /** Live registration presence of the paired webphone (webrtc) endpoint, if enabled. */
  webphoneRegistered?: boolean;
  ips: string[];
  devices?: {
    deviceId: string;
    mac?: string;
    make?: string;
    model?: string;
    label?: string;
    type?: string;
    position?: number | null;
  }[];
  deviceCount?: number;
  assignedUser?: AssignedUser | null;
  lastProvision?: { status: string; remoteIp?: string; createdAt: string } | null;
}

export interface ExtensionsListResponse {
  totalCount: number;
  extensions: ExtensionOverview[];
  graphqlOk?: boolean;
  sshOk?: boolean;
}

export interface CreateExtensionParams {
  extensionId: string;
  type?: string;
  name: string;
  outboundCid?: string;
  secret?: string;
  vmEnable?: boolean;
  vmPassword?: string;
  webphoneEnabled?: boolean;
}

export interface UpdateExtensionParams {
  extensionId: string;
  type?: string;
  name?: string;
  outboundCid?: string;
  secret?: string;
  vmEnable?: boolean;
  vmPassword?: string;
  voicemailToEmail?: string | null;
  webphoneEnabled?: boolean;
}

export function useExtensionsList() {
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useQuery<ExtensionsListResponse>({
    queryKey: ['extensions-list', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/extensions/overview', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateExtension() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async (params: CreateExtensionParams) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/extensions/create', scope);
      const { data } = await apiClient.post(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
    },
  });
}

export function useUpdateExtension() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async (params: UpdateExtensionParams) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${params.extensionId}`, scope);
      const { data } = await apiClient.patch(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
    },
  });
}

export async function fetchExtensionDetail(
  extensionId: string,
  scope?: { userId?: string | null; accountId?: string | null }
): Promise<Extension> {
  const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${extensionId}`, scope);
  const { data } = await apiClient.get(url);
  return data.data;
}

export function useDeleteExtension() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async (extensionId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${extensionId}`, scope);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
    },
  });
}

export function useBulkDeleteExtensions() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async (extensionIds: string[]) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/extensions/bulk-delete', scope);
      const { data } = await apiClient.post(url, { extensionIds });
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
      queryClient.invalidateQueries({ queryKey: ['devices-list'] });
    },
  });
}

export type BulkUpdateExtensionTypeParams = {
  extensionIds: string[];
  type: 'room' | 'department' | 'common_area' | 'user';
};

export type BulkUpdateExtensionTypeResult = {
  updated: number;
  extensionIds: string[];
  type: string;
  skipped: Array<{ extensionId: string; reason: 'not_found' | 'no_change' | 'forbidden' }>;
};

export function useBulkUpdateExtensionType() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async ({ extensionIds, type }: BulkUpdateExtensionTypeParams) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/extensions/bulk-type', scope);
      const { data } = await apiClient.post(url, { extensionIds, type });
      return data.data as BulkUpdateExtensionTypeResult;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
    },
  });
}

export function useAssignUserToExtension() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async ({ extensionId, userId }: { extensionId: string; userId: string }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${extensionId}/assign`, scope);
      const { data } = await apiClient.post(url, { userId });
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
    },
  });
}

export function useUnassignUserFromExtension() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async ({ extensionId, userId }: { extensionId: string; userId: string }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${extensionId}/assign/${userId}`, scope);
      const { data } = await apiClient.delete(url);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
    },
  });
}

export function useExtensionUsers(extensionId: string | null) {
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useQuery({
    queryKey: ['extension-users', extensionId, selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      if (!extensionId) return [];
      const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${extensionId}/users`, scope);
      const { data } = await apiClient.get(url);
      return data.data as AssignedUser[];
    },
    enabled: !!extensionId,
  });
}
