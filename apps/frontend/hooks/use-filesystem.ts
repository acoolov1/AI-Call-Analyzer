import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import type { FilesystemMetrics, FsDirListing } from '@wisecall/types';

export function useFilesystemMetrics() {
  return useQuery<FilesystemMetrics>({
    queryKey: ['filesystem-metrics'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/filesystem');
      return data;
    },
    refetchInterval: false,
    staleTime: 0,
    retry: 2,
  });
}

/** `fresh` rescans folder sizes on the server (used for the root listing on page load). */
export function useDirectoryListing(dirPath: string | null, fresh = false) {
  return useQuery<FsDirListing>({
    queryKey: ['filesystem-dir', dirPath],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/filesystem/dir', {
        params: { path: dirPath, ...(fresh ? { fresh: 1 } : {}) },
      });
      return data;
    },
    enabled: dirPath !== null,
    staleTime: 0,
    retry: 1,
  });
}
