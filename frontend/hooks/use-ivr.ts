import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface IvrEntry {
  selection: string;
  dest: string;
  ivrRet: boolean;
}

export interface Ivr {
  id: string;
  name: string;
  description: string;
  announcement: string | number;
  directdial: string;
  invalidLoops: number;
  invalidRetryRecording: string | number;
  invalidDestination: string;
  invalidRecording: string | number;
  timeoutTime: number;
  timeoutRecording: string | number;
  timeoutRetryRecording: string | number;
  timeoutDestination: string;
  timeoutLoops: number;
  timeoutAppendAnnounce: boolean;
  invalidAppendAnnounce: boolean;
  timeoutIvrRet: boolean;
  invalidIvrRet: boolean;
  entries: IvrEntry[];
}

export function useIvrList() {
  const scope = useAdminScope();

  return useQuery<{ ivrs: Ivr[] }>({
    queryKey: ['ivr-list', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/ivr', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateIvr() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (params: {
      name: string;
      description?: string;
      announcement?: number;
      directdial?: string;
      invalidLoops?: number;
      invalidRetryRecording?: number;
      invalidDestination?: string;
      invalidRecording?: number;
      timeoutTime?: number;
      timeoutRecording?: number;
      timeoutRetryRecording?: number;
      timeoutDestination?: string;
      timeoutLoops?: number;
      timeoutAppendAnnounce?: boolean;
      invalidAppendAnnounce?: boolean;
      timeoutIvrRet?: boolean;
      invalidIvrRet?: boolean;
      entries?: IvrEntry[];
    }) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/ivr', scope);
      const { data } = await apiClient.post(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ivr-list'] });
    },
  });
}

export function useUpdateIvr() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ ivrId, params }: {
      ivrId: string;
      params: {
        name: string;
        description?: string;
        announcement?: number;
        directdial?: string;
        invalidLoops?: number;
        invalidRetryRecording?: number;
        invalidDestination?: string;
        invalidRecording?: number;
        timeoutTime?: number;
        timeoutRecording?: number;
        timeoutRetryRecording?: number;
        timeoutDestination?: string;
        timeoutLoops?: number;
        timeoutAppendAnnounce?: boolean;
        invalidAppendAnnounce?: boolean;
        timeoutIvrRet?: boolean;
        invalidIvrRet?: boolean;
        entries?: IvrEntry[];
      };
    }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/ivr/${encodeURIComponent(ivrId)}`, scope);
      const { data } = await apiClient.put(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ivr-list'] });
    },
  });
}

export function useDeleteIvr() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (ivrId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/ivr/${encodeURIComponent(ivrId)}`, scope);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ivr-list'] });
    },
  });
}
