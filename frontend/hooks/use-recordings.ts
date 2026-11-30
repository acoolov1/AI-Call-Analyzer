import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface Recording {
  id: string;
  displayname?: string;
  name?: string;
  description?: string;
  filename?: string;
  fcode?: string;
  fcode_pass?: string;
  fcode_lang?: string;
  files?: Record<string, Record<string, Record<string, string>>>;
  languages?: string[];
}

export function useRecordingsList() {
  const scope = useAdminScope();

  return useQuery<{ recordings: Recording[] }>({
    queryKey: ['recordings-list', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/recordings', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateRecording() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (params: { name: string; description?: string; file?: File }) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/recordings', scope);
      const formData = new FormData();
      formData.append('name', params.name);
      if (params.description) formData.append('description', params.description);
      if (params.file) formData.append('file', params.file);
      const { data } = await apiClient.post(url, formData);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recordings-list'] });
    },
  });
}

export function useUpdateRecording() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ recordingId, params }: { recordingId: string; params: { name?: string; description?: string; playback?: string; codecs?: string } }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/recordings/${encodeURIComponent(recordingId)}`, scope);
      const { data } = await apiClient.put(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recordings-list'] });
    },
  });
}

export function useDeleteRecording() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (recordingId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/recordings/${encodeURIComponent(recordingId)}`, scope);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recordings-list'] });
    },
  });
}

export function useUploadRecordingAudio() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ recordingId, file }: { recordingId: string; file: File }) => {
      const formData = new FormData();
      formData.append('file', file);
      const url = buildApiUrl(`/api/v1/integrations/freepbx/recordings/${encodeURIComponent(recordingId)}/audio`, scope);
      const { data } = await apiClient.post(url, formData);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recordings-list'] });
    },
  });
}

export function useDeleteRecordingAudio() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (recordingId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/recordings/${encodeURIComponent(recordingId)}/audio`, scope);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recordings-list'] });
    },
  });
}
