import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';

export interface MyWebphone {
  enabled: boolean;
  deskExtension?: string;
  name?: string | null;
}

/**
 * Whether the CURRENT user has a webphone-enabled extension. Drives the dashboard launch
 * button. Auth-only (no admin permission); resolves the user's own extension on the backend.
 */
export function useMyWebphone(options?: { enabled?: boolean }) {
  return useQuery<MyWebphone>({
    queryKey: ['my-webphone'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/integrations/freepbx/webphone/me');
      return (data?.data as MyWebphone) || { enabled: false };
    },
    enabled: options?.enabled ?? true,
    staleTime: 60_000,
    retry: 1,
  });
}
