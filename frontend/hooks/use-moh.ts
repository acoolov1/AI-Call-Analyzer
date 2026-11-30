import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface MohCategory {
  id: string;
  category: string;
  type: string;
  random: boolean;
  isDefault?: boolean;
  directory?: string;
  playbackOrder?: string;
  files: string[];
}

export function useMohList() {
  const scope = useAdminScope();

  return useQuery<{ categories: MohCategory[] }>({
    queryKey: ['moh-list', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/moh', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateMoh() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (params: { name: string; type?: string; file?: File }) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/moh', scope);
      const formData = new FormData();
      formData.append('name', params.name);
      if (params.type) formData.append('type', params.type);
      if (params.file) formData.append('file', params.file);
      const { data } = await apiClient.post(url, formData);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['moh-list'] });
    },
  });
}

export function useUpdateMoh() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ categoryId, params }: { categoryId: string; params: { type?: string; random?: boolean } }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/moh/${encodeURIComponent(categoryId)}`, scope);
      const { data } = await apiClient.put(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['moh-list'] });
    },
  });
}

export function useDeleteMoh() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (categoryId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/moh/${encodeURIComponent(categoryId)}`, scope);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['moh-list'] });
    },
  });
}

export function useUploadMohAudio() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ categoryId, file }: { categoryId: string; file: File }) => {
      const formData = new FormData();
      formData.append('file', file);
      const url = buildApiUrl(`/api/v1/integrations/freepbx/moh/${encodeURIComponent(categoryId)}/audio`, scope);
      const { data } = await apiClient.post(url, formData);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['moh-list'] });
    },
  });
}

export function useDeleteMohAudio() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ categoryId, fileName }: { categoryId: string; fileName: string }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/moh/${encodeURIComponent(categoryId)}/audio`, scope);
      const { data } = await apiClient.delete(url, { params: { file: fileName } });
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['moh-list'] });
    },
  });
}
