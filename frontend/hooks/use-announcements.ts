import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { buildApiUrl } from '@/lib/api-helpers';
import { useAdminScope } from './use-admin-scope';

export interface Announcement {
  id: string;
  announcementId: number | string;
  description: string;
  allowSkip: boolean;
  returnIvr: boolean;
  noanswer: boolean;
  repeatMsg: number;
  recordingId?: number | null;
  postDest?: string;
}

export interface AnnouncementsListResponse {
  totalCount: number;
  announcements: Announcement[];
}

export function useAnnouncementsList() {
  const scope = useAdminScope();

  return useQuery<AnnouncementsListResponse>({
    queryKey: ['announcements-list', scope.userId || null, scope.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/announcements', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

export function useCreateAnnouncement() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (params: {
      description: string;
      recording_id?: number;
      allow_skip?: boolean;
      return_ivr?: boolean;
      noanswer?: boolean;
      repeat_msg?: number;
      post_dest: string;
    }) => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/announcements', scope);
      const { data } = await apiClient.post(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements-list'] });
    },
  });
}

export function useUpdateAnnouncement() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async ({ announcementId, params }: {
      announcementId: string | number;
      params: {
        description: string;
        recording_id?: number;
        allow_skip?: boolean;
        return_ivr?: boolean;
        noanswer?: boolean;
        repeat_msg?: number;
        post_dest: string;
      };
    }) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/announcements/${encodeURIComponent(announcementId)}`, scope);
      const { data } = await apiClient.put(url, params);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements-list'] });
    },
  });
}

export function useDeleteAnnouncement() {
  const queryClient = useQueryClient();
  const scope = useAdminScope();

  return useMutation({
    mutationFn: async (announcementId: string | number) => {
      const url = buildApiUrl(`/api/v1/integrations/freepbx/announcements/${encodeURIComponent(announcementId)}`, scope);
      const { data } = await apiClient.delete(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements-list'] });
    },
  });
}
