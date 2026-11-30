import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface Trunk {
  trunkId: string;
  tech: string;
  channelId: string;
  disabled: boolean;
  registration: string;
}

export interface TrunksListResponse {
  trunks: Trunk[];
}

export function useTrunksList() {
  const scope = useAdminScope();

  return useQuery<TrunksListResponse>({
    queryKey: ['trunks-list', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/trunks', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useEnableTrunk() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (trunkId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/trunks/${trunkId}/enable`, scope);
      const { data } = await apiClient.post(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trunks-list'] });
    },
  });
}

export function useDisableTrunk() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (trunkId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/trunks/${trunkId}/disable`, scope);
      const { data } = await apiClient.post(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trunks-list'] });
    },
  });
}
