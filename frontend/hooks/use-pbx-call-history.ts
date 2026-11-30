import { useQuery, keepPreviousData } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface PbxCall {
  uniqueid: string;
  calldate: string;
  timestamp: number;
  occurredAt?: string | null;
  callerNumber: string;
  callerName: string;
  dialedNumber: string;
  calleeNumber: string;
  calleeName: string;
  duration: number;
  billsec: number;
  disposition: string;
  did: string;
  recordingfile: string;
  hasRecording: boolean;
}

export interface PbxCallHistoryPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PbxCallHistoryResponse {
  calls: PbxCall[];
  pagination: PbxCallHistoryPagination;
  // Present for regular (per-user) viewers. hasExtension=false means the user has no
  // extension assigned (so there is nothing to show), as opposed to an empty result.
  scope?: { hasExtension: boolean };
}

export interface PbxCallHistoryParams {
  startDate: string;
  endDate: string;
  timeZone: string;
  page?: number;
  limit?: number;
  source?: string;
  destination?: string;
  disposition?: string;
}

export function usePbxCallHistory(params: PbxCallHistoryParams | null) {
  const scope = useAdminScope();

  return useQuery<PbxCallHistoryResponse>({
    queryKey: ['pbx-call-history', scope.userId || null, scope.accountId || null, params],
    queryFn: async () => {
      if (!params) throw new Error('No params');
      const qs = new URLSearchParams();
      qs.set('startDate', params.startDate);
      qs.set('endDate', params.endDate);
      qs.set('timeZone', params.timeZone);
      if (params.page) qs.set('page', String(params.page));
      if (params.limit) qs.set('limit', String(params.limit));
      if (params.source) qs.set('source', params.source);
      if (params.destination) qs.set('destination', params.destination);
      if (params.disposition) qs.set('disposition', params.disposition);

      const base = `/api/v1/integrations/freepbx/pbx-call-history?${qs.toString()}`;
      const url = buildApiUrl(base, scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    enabled: !!params,
    retry: 1,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });
}
