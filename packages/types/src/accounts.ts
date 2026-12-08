// Users, accounts, sites, memberships and account-level settings.

import type { ProvisionSettings } from './devices';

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

export interface AdminUser {
  id: string;
  email: string;
  role: 'super_admin' | 'admin' | 'account_owner' | 'account_admin' | 'user';
  canUseApp: boolean;
  accountId?: string | null;
  siteId?: string | null;
  subscriptionTier: string;
  firstName?: string;
  lastName?: string;
  companyName?: string;
  timezone: string;
  createdAt: string;
  updatedAt: string;
  callCount: number;
  defaultAccountId?: string | null;
  defaultAccountName?: string;
  defaultRole?: 'account_owner' | 'account_admin' | 'user' | 'admin' | 'super_admin';
  activeAccountId?: string | null;
  activeAccountName?: string;
  activeRole?: 'account_owner' | 'account_admin' | 'user' | 'admin' | 'super_admin';
  accounts?: Array<{
    accountId: string;
    accountName: string;
    role: 'account_owner' | 'account_admin' | 'user';
    isDefault: boolean;
  }>;
}

export interface UserDetails extends User {
  callCount: number;
  accountMemberships?: Array<{
    userId: string;
    accountId: string;
    siteId: string | null;
    role: 'account_owner' | 'account_admin' | 'user';
    isDefault: boolean;
    accountName: string;
    accountStatus: string;
    siteName: string;
    siteTimezone: string;
  }>;
}

export interface AdminUserMembership {
  userId: string;
  accountId: string;
  siteId: string | null;
  role: 'account_owner' | 'account_admin' | 'user';
  isDefault: boolean;
  accountName: string;
  accountStatus: string;
  siteName: string;
  siteTimezone: string;
}

export interface AdminUserAccountSite {
  id: string;
  name: string;
  isPrimary: boolean;
  timezone: string;
}

export interface AdminAccount {
  id: string
  name: string
  slug: string
  status: string
  billingEmail: string
  phone: string
  addressLine1: string
  addressLine2: string
  city: string
  state: string
  postalCode: string
  country: string
  subscriptionTier: string
  memberCount: number
  siteCount: number
  callCount: number
  owner: {
    id: string
    email: string
    firstName: string
    lastName: string
  } | null
  primarySite: {
    id: string
    name: string
    timezone: string
  } | null
  /** Present on the console accounts list only. */
  tenant?: AdminAccountTenant | null
  createdAt: string | null
  updatedAt: string | null
}

export interface AdminAccountTenant {
  tenantCode: string
  status: string
  serverName: string | null
}

export interface CreateAdminAccountPayload {
  account: {
    name: string
    status?: string
    billingEmail?: string
    phone?: string
    addressLine1?: string
    addressLine2?: string
    city?: string
    state?: string
    postalCode?: string
    country?: string
    subscriptionTier?: string
  }
  site: {
    name: string
    timezone?: string
    addressLine1?: string
    addressLine2?: string
    city?: string
    state?: string
    postalCode?: string
    country?: string
  }
  // Every account starts with its owner. Without portal access the email is optional and
  // nothing is sent; with it the owner is emailed an invite to set their password.
  owner: {
    firstName: string
    lastName: string
    email?: string
    canUseApp: boolean
  }
  // Optionally pin the Asterisk server to provision the tenant on.
  // Omit to let the backend auto-pick a server with capacity.
  serverId?: string | null
}

export interface UpdateAdminAccountPayload extends Partial<CreateAdminAccountPayload['account']> {
  status?: string
}

export type AdminMemberRole = 'account_owner' | 'account_admin' | 'user'

export interface MemberExtension {
  id: string
  extNumber: string
  name: string
}

export interface MemberDevice {
  id: string
  mac: string
  make: string
  model: string
}

export interface AdminMember {
  id: string
  email: string
  role: AdminMemberRole
  status: string
  canUseApp: boolean
  firstName: string
  lastName: string
  timezone: string
  accountId: string | null
  siteId: string | null
  siteName: string
  callCount: number
  extensions: MemberExtension[]
  devices: MemberDevice[]
  portalInviteState: 'not_invited' | 'invited_pending' | 'accepted'
  portalInvitation: {
    id: string
    userId: string
    accountId: string | null
    email: string
    sendCount: number
    lastSentAt: string | null
    acceptedAt: string | null
    expiresAt: string | null
    createdByUserId: string | null
    createdAt: string | null
    updatedAt: string | null
    inviteState: 'not_invited' | 'invited_pending' | 'accepted'
  } | null
  createdAt: string | null
  updatedAt: string | null
}

export interface CreateAdminMemberPayload {
  email?: string
  firstName?: string
  lastName?: string
  role: AdminMemberRole
  siteId?: string | null
  timezone?: string
  canUseApp?: boolean
}

export interface UpdateAdminMemberPayload {
  email?: string
  firstName?: string
  lastName?: string
  timezone?: string
  role?: AdminMemberRole
  status?: string
  siteId?: string | null
  canUseApp?: boolean
}

export interface AdminSite {
  id: string
  accountId: string
  name: string
  slug: string
  status: string
  isPrimary: boolean
  addressLine1: string
  addressLine2: string
  city: string
  state: string
  postalCode: string
  country: string
  timezone: string
  callerIdName: string
  callerIdNumber: string
  memberCount: number
  createdAt: string | null
  updatedAt: string | null
}

export interface AdminSitePayload {
  name: string
  status?: string
  isPrimary?: boolean
  timezone?: string
  addressLine1?: string
  addressLine2?: string
  city?: string
  state?: string
  postalCode?: string
  country?: string
  callerIdName?: string
  callerIdNumber?: string
}

export interface AccountSettings {
  accountId: string;
  accountName: string;
  billingSettings: {
    basePlanMonthlyChargeUsd?: number | null;
    basePlanIncludedAudioHours?: number | null;
  };
  provisionSettings: ProvisionSettings;
}

/** Whether the public sign-up page accepts new accounts (instance-wide). */
export interface SignupSettings {
  signupsEnabled: boolean
}

export interface EmailIntegrationStatus {
  configured: boolean
  missingEnvVars: string[]
  redirectUri: string
  requiredScopes: string[]
  connected: boolean
  connectedEmail: string | null
  scopes: string[]
  missingScopes: string[]
  connectedByUserId: string | null
  createdAt: string | null
  updatedAt: string | null
}
