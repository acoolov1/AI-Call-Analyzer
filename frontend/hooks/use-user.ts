import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { FreePbxSettings, TwilioSettings, OpenAISettings, ProvisionSettings } from '@/types/interaction';
export type { TwilioSettings } from '@/types/interaction';

// User type matching backend response
export interface User {
  id: string;
  email: string;
  role: 'super_admin' | 'admin' | 'account_owner' | 'account_admin' | 'user';
  isAdmin: boolean;
  isAccountManager?: boolean;
  canUseApp: boolean;
  createdAt: string;
  updatedAt: string;
  subscriptionTier: 'free' | 'pro' | 'enterprise';
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  timezone?: string;
  firstName?: string;
  lastName?: string;
  companyName?: string;
  accountId?: string | null;
  siteId?: string | null;
  accountName?: string;
  // Active account's PBX platform; drives the Extensions page FreePBX/Asterisk branch.
  pbxPlatform?: 'freepbx' | 'asterisk';
  siteName?: string;
  phone?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  tosAcceptedAt?: string | null;
  privacyAcceptedAt?: string | null;
  tosVersion?: string;
  privacyVersion?: string;
  twilioSettings?: TwilioSettings;
  freepbxSettings?: FreePbxSettings;
  openaiSettings?: OpenAISettings;
  billingSettings?: {
    basePlanMonthlyChargeUsd?: number | null;
    basePlanIncludedAudioHours?: number | null;
  };
  provisionSettings?: ProvisionSettings;
  accessibleAccounts?: Array<{
    userId?: string;
    accountId: string;
    siteId?: string | null;
    role: 'account_owner' | 'account_admin' | 'user';
    isDefault: boolean;
    accountName: string;
    accountStatus?: string;
    siteName?: string;
    siteTimezone?: string;
  }>;
  defaultMembership?: {
    accountId: string;
    siteId?: string | null;
    role: 'account_owner' | 'account_admin' | 'user';
    isDefault: boolean;
    accountName: string;
    accountStatus?: string;
    siteName?: string;
    siteTimezone?: string;
  } | null;
  defaultAccountId?: string | null;
  defaultAccountName?: string;
  defaultSiteId?: string | null;
  defaultSiteName?: string;
  defaultRole?: 'super_admin' | 'admin' | 'account_owner' | 'account_admin' | 'user';
  activeMembership?: {
    accountId: string;
    siteId?: string | null;
    role: 'account_owner' | 'account_admin' | 'user';
    isDefault: boolean;
    accountName: string;
    accountStatus?: string;
    siteName?: string;
    siteTimezone?: string;
  } | null;
  activeAccountId?: string | null;
  activeAccountName?: string;
  activeSiteId?: string | null;
  activeSiteName?: string;
  activeRole?: 'super_admin' | 'admin' | 'account_owner' | 'account_admin' | 'user';
}

// Fetch current user information
export function useUser() {
  const query = useQuery<User>({
    queryKey: ['user'],
    queryFn: async () => {
      try {
        const { data } = await apiClient.get('/api/v1/user');
        return data.data;
      } catch (error: any) {
        console.error('Error fetching user:', error.response?.data || error.message);
        throw error;
      }
    },
    retry: 1,
    retryDelay: 1000,
  });

  return {
    ...query,
    mutate: query.refetch,
  };
}

