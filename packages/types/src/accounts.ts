// Users, accounts, sites, memberships and account-level settings.

import type { ProvisionSettings } from './devices';

export type PlatformRole = 'super_admin' | 'admin'
export type AccountRole = 'account_owner' | 'account_admin' | 'user'
export type MemberStatus = 'active' | 'inactive'

/** A person's access to one account. */
export interface AccountMembership {
  accountId: string
  accountName: string
  accountStatus: string
  siteId: string | null
  siteName: string
  siteTimezone: string
  role: AccountRole
  status: MemberStatus
  canUseApp: boolean
  isDefault: boolean
}

/**
 * GET /user: the person plus the account the request acted on (the tab's selected account,
 * or the default). Platform staff outside a customer account have no membership.
 */
export interface User {
  id: string
  email: string
  firstName: string
  lastName: string
  timezone: string
  /** Person-wide switch; inactive people cannot sign in anywhere. */
  status: MemberStatus
  platformRole: PlatformRole | null
  /** The platform role, or the role in the active account. */
  role: PlatformRole | AccountRole
  isAdmin: boolean
  /** May work in the active account (platform staff always may). */
  canUseApp: boolean
  createdAt: string
  updatedAt: string
  memberships: AccountMembership[]
  membership: AccountMembership | null
  accountId: string | null
  accountName: string
  siteId: string | null
  siteName: string
  subscriptionTier: 'free' | 'starter' | 'pro' | 'enterprise'
  stripeCustomerId?: string
  stripeSubscriptionId?: string
  tosAcceptedAt?: string | null
  privacyAcceptedAt?: string | null
  tosVersion?: string
  privacyVersion?: string
  billingSettings?: {
    basePlanMonthlyChargeUsd?: number | null
    basePlanIncludedAudioHours?: number | null
  }
  provisionSettings?: ProvisionSettings
}

/** Console users list: everyone, with the accounts they belong to. */
export interface AdminUser {
  id: string
  email: string
  firstName: string
  lastName: string
  timezone: string
  status: MemberStatus
  platformRole: PlatformRole | null
  createdAt: string
  updatedAt: string
  memberships: AccountMembership[]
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

/** One person in an account's member list; role, site, status and app access are this account's. */
export interface AccountMember {
  id: string
  email: string
  role: AccountRole
  status: MemberStatus
  canUseApp: boolean
  isDefault: boolean
  firstName: string
  lastName: string
  timezone: string
  accountId: string
  siteId: string | null
  siteName: string
  extensions: MemberExtension[]
  devices: MemberDevice[]
  /** Also a member elsewhere: name, email and timezone are then theirs, not this account's, to change. */
  belongsToOtherAccounts: boolean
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

export interface CreateAccountMemberPayload {
  email?: string
  firstName?: string
  lastName?: string
  role: AccountRole
  siteId?: string | null
  timezone?: string
  canUseApp?: boolean
}

/** Creating a member either creates the person or adds someone who already has a login. */
export interface CreateAccountMemberResult {
  member: AccountMember
  addedExistingUser: boolean
}

export interface UpdateAccountMemberPayload {
  email?: string
  firstName?: string
  lastName?: string
  timezone?: string
  role?: AccountRole
  status?: MemberStatus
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
