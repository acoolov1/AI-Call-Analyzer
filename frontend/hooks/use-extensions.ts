import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { useAdminUser } from '@/contexts/AdminUserContext';
import { buildApiUrl } from '@/lib/api-helpers';
import type { LineKeyConfig } from '@/hooks/use-yealink-provisions';

export interface Extension {
  extensionId: string;
  name: string | null;
  outboundCid: string;
  vmEnabled: boolean;
  vmPassword: string;
  extPassword: string;
  tech: string;
  dial: string;
}

export interface ExtensionOverview extends Extension {
  status: 'online' | 'offline' | 'deleted';
  ips: string[];
  provision: null | {
    macAddress: string;
    model: string;
    sipPort: number;
    transportType: number;
    lineKeys: LineKeyConfig[];
    hasWebPassword?: boolean;
  };
  lastProvision: null | { status: string; remoteIp: string; createdAt: string };
  deletedFromPbx?: boolean;
}

export interface ExtensionsListResponse {
  totalCount: number;
  extensions: ExtensionOverview[];
}

export interface CreateExtensionParams {
  extensionId: string;
  name: string;
  outboundCid?: string;
  secret?: string;
  vmEnable?: boolean;
  vmPassword?: string;
}

export function useExtensionsList() {
  const { selectedUserId } = useAdminUser();

  return useQuery<ExtensionsListResponse>({
    queryKey: ['extensions-list', selectedUserId || 'current'],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/extensions/overview', selectedUserId);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateExtension() {
  const queryClient = useQueryClient();
  const { selectedUserId } = useAdminUser();

  return useMutation({
    mutationFn: async (params: CreateExtensionParams) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/extensions/create', selectedUserId);
      const { data } = await apiClient.post(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
    },
  });
}

export interface UpdateExtensionParams {
  extensionId: string;
  name?: string;
  outboundCid?: string;
  secret?: string;
  vmEnable?: boolean;
  vmPassword?: string;
}

export function useUpdateExtension() {
  const queryClient = useQueryClient();
  const { selectedUserId } = useAdminUser();

  return useMutation({
    mutationFn: async (params: UpdateExtensionParams) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${params.extensionId}`, selectedUserId);
      const { data } = await apiClient.patch(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
    },
  });
}

export async function fetchExtensionDetail(extensionId: string, selectedUserId?: string | null): Promise<Extension> {
  const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${extensionId}`, selectedUserId);
  const { data } = await apiClient.get(url);
  return data.data;
}

export function useDeleteExtension() {
  const queryClient = useQueryClient();
  const { selectedUserId } = useAdminUser();

  return useMutation({
    mutationFn: async (extensionId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${extensionId}`, selectedUserId);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extensions-list'] });
    },
  });
}
