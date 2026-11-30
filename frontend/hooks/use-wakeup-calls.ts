import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface WakeupCall {
  id: string;
  filename: string;
  timestamp: number;
  time: string;
  date: string;
  destination: string;
  language: string;
}

export interface WakeupSettings {
  maxretries: number;
  waittime: number;
  retrytime: number;
  cnam: string;
  cid: string;
  operator_mode: boolean;
  extensionlength: number;
  operator_extensions: string[];
}

export interface WakeupListResponse {
  calls: WakeupCall[];
  settings: WakeupSettings;
  extensions: Record<string, string>;
  version: string;
}

export function useWakeupCallsList() {
  const scope = useAdminScope();

  return useQuery<WakeupListResponse>({
    queryKey: ['wakeup-calls-list', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/wakeup-calls', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateWakeupCall() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (params: {
      destination: string;
      day: string;
      time: string;
      timeZone: string;
      language?: string;
    }) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/wakeup-calls', scope);
      const { data } = await apiClient.post(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['wakeup-calls-list'] });
    },
  });
}

export function useDeleteWakeupCall() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ callId, ext }: { callId: string; ext: string }) => {
      const url = buildApiUrl(
        `/api/v1/integrations/freepbx/wakeup-calls/${encodeURIComponent(callId)}?ext=${encodeURIComponent(ext)}`,
        scope,
      );
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['wakeup-calls-list'] });
    },
  });
}

export function useUpdateWakeupSettings() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (params: Partial<WakeupSettings>) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/wakeup-calls/settings', scope);
      const { data } = await apiClient.put(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['wakeup-calls-list'] });
    },
  });
}
