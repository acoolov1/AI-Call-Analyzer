import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface RingGroup {
  id: string;
  groupNumber: number | string;
  description: string;
  strategy: string;
  extensionList: string;
  ringTime: number;
  groupPrefix: string;
  ringingMusic: string;
  callRecording: string;
}

export interface WebphonePair {
  deskExt: string;
  webrtcExt: string;
}

export interface RingGroupsListResponse {
  totalCount: number;
  ringGroups: RingGroup[];
  webphonePairs?: WebphonePair[];
}

export function useRingGroupsList() {
  const scope = useAdminScope();

  return useQuery<RingGroupsListResponse>({
    queryKey: ['ring-groups-list', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/ring-groups', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateRingGroup() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (params: {
      groupNumber: number;
      description?: string;
      strategy?: string;
      extensionList: string;
      ringTime?: number;
      groupPrefix?: string;
      ringingMusic?: string;
      callRecording?: string;
    }) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/ring-groups', scope);
      const { data } = await apiClient.post(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ring-groups-list'] });
    },
  });
}

export function useUpdateRingGroup() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ groupNumber, params }: { groupNumber: string | number; params: Partial<RingGroup> }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/ring-groups/${encodeURIComponent(groupNumber)}`, scope);
      const { data } = await apiClient.put(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ring-groups-list'] });
    },
  });
}

export function useDeleteRingGroup() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (groupNumber: string | number) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/ring-groups/${encodeURIComponent(groupNumber)}`, scope);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ring-groups-list'] });
    },
  });
}
