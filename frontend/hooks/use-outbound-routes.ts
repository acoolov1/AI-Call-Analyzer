import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface DialPattern {
  prefix: string;
  matchPattern: string;
  prepend: string;
}

export interface OutboundRoute {
  routeId: string;
  name: string;
  outcid: string;
  outcidMode: string;
  password: string;
  emergencyRoute: boolean;
  intracompanyRoute: boolean;
  mohclass: string;
  seq: number;
  patterns: DialPattern[];
  trunks: number[];
  allowedExtensions: string[];
}

export interface OutboundRoutesListResponse {
  routes: OutboundRoute[];
}

export interface CreateOutboundRouteParams {
  name: string;
  outcid?: string;
  outcidMode?: string;
  password?: string;
  emergencyRoute?: boolean;
  intracompanyRoute?: boolean;
  mohclass?: string;
  patterns?: DialPattern[];
  trunks?: number[];
  allowedExtensions?: string[];
}

export type UpdateOutboundRouteParams = CreateOutboundRouteParams;

export function useOutboundRoutesList() {
  const scope = useAdminScope();

  return useQuery<OutboundRoutesListResponse>({
    queryKey: ['outbound-routes-list', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/outbound-routes', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateOutboundRoute() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (params: CreateOutboundRouteParams) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/outbound-routes', scope);
      const { data } = await apiClient.post(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['outbound-routes-list'] });
    },
  });
}

export function useUpdateOutboundRoute() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ routeId, params }: { routeId: string; params: UpdateOutboundRouteParams }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/outbound-routes/${routeId}`, scope);
      const { data } = await apiClient.put(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['outbound-routes-list'] });
    },
  });
}

export function useDeleteOutboundRoute() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (routeId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/outbound-routes/${routeId}`, scope);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['outbound-routes-list'] });
    },
  });
}
