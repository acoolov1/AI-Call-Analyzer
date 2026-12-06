import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface LineKeyConfig {
  type: 'line' | 'blf' | 'disabled';
  label?: string;
  value?: string;
  account?: number;
}

export interface YealinkProvision {
  id: string;
  userId: string;
  extensionId: string;
  macAddress: string;
  sipPort: number;
  transportType: number;
  lineKeys: LineKeyConfig[];
  deviceModel?: string | null;
  hasWebPassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertProvisionParams {
  extensionId: string;
  macAddress: string;
  sipPort?: number;
  transportType?: number;
  lineKeys?: LineKeyConfig[];
  webPassword?: string;
}

export const DEFAULT_LINE_KEYS: LineKeyConfig[] = [
  { type: 'line', account: 1 },
  { type: 'line', account: 1 },
  ...Array.from({ length: 14 }, () => ({ type: 'disabled' as const })),
];

export function useYealinkProvisions() {
  const scope = useAdminScope();

  return useQuery<YealinkProvision[]>({
    queryKey: ['yealink-provisions', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/yealink/provisions', scope);
      const { data } = await apiClient.get(url);
      return data.provisions;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useUpsertProvision() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (params: UpsertProvisionParams) => {
      const url = buildApiUrl('/api/v1/yealink/provisions', scope);
      const { data } = await apiClient.post(url, params);
      return data.provision;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['yealink-provisions'] });
    },
  });
}

export function useDeleteProvision() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (extensionId: string) => {
      const url = buildApiUrl(`/api/v1/yealink/provisions/${extensionId}`, scope);
      const { data } = await apiClient.delete(url);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['yealink-provisions'] });
    },
  });
}

export function useDownloadProvision() {
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (extensionId: string) => {
      const url = buildApiUrl(`/api/v1/yealink/provisions/${extensionId}/download`, scope);
      const { data } = await apiClient.get(url, { responseType: 'blob' });
      return data;
    },
  });
}
