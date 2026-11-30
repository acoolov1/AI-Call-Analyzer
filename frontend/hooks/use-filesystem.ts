import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';

export interface FsTopLevel {
  name: string;
  sizeBytes: number;
}

export interface FsLargestFile {
  path: string;
  sizeBytes: number;
}

export interface FsRecentFile {
  path: string;
  sizeBytes: number;
  modified: string;
}

export interface FilesystemMetrics {
  timestamp: number;
  root: string;
  totalBytes: number;
  sourceBytes: number;
  dependencyBytes: number;
  fileCount: number;
  dirCount: number;
  topLevel: FsTopLevel[];
  largestFiles: FsLargestFile[];
  recentFiles: FsRecentFile[];
  disk: {
    totalBytes: number;
    usedBytes: number;
    availBytes: number;
    percentUsed: number;
  };
  cached: boolean;
}

export interface FsEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  sizeBytes: number | null;
  modified: string | null;
  childCount: number | null;
  heavy: boolean;
}

export interface FsDirListing {
  path: string;
  parent: string | null;
  entries: FsEntry[];
}

export function useFilesystemMetrics() {
  return useQuery<FilesystemMetrics>({
    queryKey: ['filesystem-metrics'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/filesystem');
      return data;
    },
    refetchInterval: false,
    staleTime: 60000,
    retry: 2,
  });
}

export function useDirectoryListing(dirPath: string | null) {
  return useQuery<FsDirListing>({
    queryKey: ['filesystem-dir', dirPath],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/filesystem/dir', {
        params: { path: dirPath },
      });
      return data;
    },
    enabled: dirPath !== null,
    staleTime: 30000,
    retry: 1,
  });
}
