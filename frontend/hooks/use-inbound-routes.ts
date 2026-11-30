import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { useAdminUser } from '@/contexts/AdminUserContext';
import { buildApiUrl } from '@/lib/api-helpers';

export interface InboundRoute {
  id: string;
  extension: string;
  cidnum: string;
  description: string;
  destination: string;
  rawDestination?: string;
}

export interface InboundRoutesListResponse {
  totalCount: number;
  routes: InboundRoute[];
}

export interface CreateInboundRouteParams {
  extension?: string;
  cidnum?: string;
  description?: string;
  destination: string;
}

export interface UpdateInboundRouteParams {
  extension?: string;
  cidnum?: string;
  description?: string;
  destination: string;
}

export function useInboundRoutesList() {
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useQuery<InboundRoutesListResponse>({
    queryKey: ['inbound-routes-list', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/inbound-routes', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateInboundRoute() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async (params: CreateInboundRouteParams) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/inbound-routes', scope);
      const { data } = await apiClient.post(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inbound-routes-list'] });
    },
  });
}

export function useUpdateInboundRoute() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async ({ routeId, params }: { routeId: string; params: UpdateInboundRouteParams }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/inbound-routes/${encodeURIComponent(routeId)}`, scope);
      const { data } = await apiClient.put(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inbound-routes-list'] });
    },
  });
}

export function useDeleteInboundRoute() {
  const queryClient = useQueryClient();
  const { selectedUserId, selectedAccountId } = useAdminUser();
  const scope = { userId: selectedUserId, accountId: selectedAccountId };

  return useMutation({
    mutationFn: async (routeId: string) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/inbound-routes/${encodeURIComponent(routeId)}`, scope);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inbound-routes-list'] });
    },
  });
}
