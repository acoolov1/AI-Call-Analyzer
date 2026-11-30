import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { FreePbxSettings, TwilioSettings, OpenAISettings, ProvisionSettings } from '@/types/interaction';

export interface AccountSettings {
  accountId: string;
  accountName: string;
  freepbxSettings: FreePbxSettings;
  openaiSettings: OpenAISettings;
  billingSettings: {
    basePlanMonthlyChargeUsd?: number | null;
    basePlanIncludedAudioHours?: number | null;
  };
  twilioSettings: TwilioSettings;
  provisionSettings: ProvisionSettings;
}

export function useAccountSettings(accountId?: string | null) {
  const key = accountId || 'current';

  return useQuery<AccountSettings>({
    queryKey: ['account-settings', key],
    queryFn: async () => {
      const url = accountId
        ? `/api/v1/account/settings?accountId=${accountId}`
        : '/api/v1/account/settings';
      const { data } = await apiClient.get(url);
      return data.data;
    },
    retry: 1,
    retryDelay: 1000,
  });
}

export function useSaveAccountSettings(accountId?: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const url = accountId
        ? `/api/v1/account/settings?accountId=${accountId}`
        : '/api/v1/account/settings';
      const { data } = await apiClient.patch(url, payload);
      return data.data as AccountSettings;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-settings'] });
    },
  });
}
