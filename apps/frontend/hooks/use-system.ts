import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import type { SystemMetrics, SystemMetricsHistoryPoint } from '@wisecall/types';

export function useSystemMetrics() {
  return useQuery<SystemMetrics>({
    queryKey: ['system-metrics'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/system');
      return data;
    },
    refetchInterval: false, // Snapshot on load (not real-time)
    staleTime: 30000, // Cache for 30 seconds
    retry: 2,
  });
}

export function useSystemMetricsHistory(params: { startDate?: string | null; endDate?: string | null }) {
  const { startDate, endDate } = params || {};
  return useQuery<{ startDate: string; endDate: string; points: SystemMetricsHistoryPoint[] }>({
    queryKey: ['system-metrics-history', { startDate, endDate }],
    queryFn: async () => {
      const q: { startDate?: string; endDate?: string } = {};
      if (startDate) q.startDate = startDate;
      if (endDate) q.endDate = endDate;
      const { data } = await apiClient.get('/api/v1/admin/system/history', { params: q });
      return data;
    },
    staleTime: 30000,
    retry: 2,
  });
}

