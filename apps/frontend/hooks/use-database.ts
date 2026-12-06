import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import type { DatabaseMetrics, TableDetail } from '@wisecall/types';

export function useDatabaseMetrics() {
  return useQuery<DatabaseMetrics>({
    queryKey: ['database-metrics'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/database');
      return data;
    },
    refetchInterval: false,
    staleTime: 30000,
    retry: 2,
  });
}

export function useDatabaseTable(schema: string | null, table: string | null) {
  return useQuery<TableDetail>({
    queryKey: ['database-table', schema, table],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/database/table', {
        params: { schema, table },
      });
      return data;
    },
    enabled: !!schema && !!table,
    staleTime: 60000,
    retry: 1,
  });
}
