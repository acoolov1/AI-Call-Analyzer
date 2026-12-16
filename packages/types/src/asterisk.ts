// Shared types for the Asterisk integration (Phase 1).

import type { AsteriskExtensionType, DestinationType, PhoneNumberType, RingGroupStrategy, SipTransport } from './catalog'

export type AsteriskServerStatus = 'new' | 'provisioning' | 'online' | 'degraded' | 'offline'
export type AsteriskTenantStatus = 'provisioning' | 'active' | 'error' | 'disabled'

export interface AsteriskHealthCheck {
  ok: boolean
  error?: string
  detected?: string | null
  target?: string
  matchesTarget?: boolean
  /** TLS check: where it connected, and when the presented certificate expires. */
  host?: string
  port?: number
  expiresAt?: string | null
}

export interface AsteriskProvisionProgress {
  status: 'running' | 'success' | 'failed'
  phase?: string
  index?: number
  total?: number
  error?: string
  startedAt?: string
  finishedAt?: string
}

export interface AsteriskHealthSnapshot {
  status: AsteriskServerStatus
  checkedAt?: string
  asteriskVersion?: string | null
  osVersion?: string | null
  kernelVersion?: string | null
  provision?: AsteriskProvisionProgress
  checks?: {
    ssh?: AsteriskHealthCheck
    version?: AsteriskHealthCheck
    include?: AsteriskHealthCheck
    ami?: AsteriskHealthCheck
    /** Trusted certificate on the WSS port; shown on the TLS dot, not part of the status. */
    tls?: AsteriskHealthCheck
  }
}

export interface AsteriskServer {
  id: string
  name: string
  sshHost: string
  sshPort: number
  sshUsername: string
  hasSshPrivateKey: boolean
  hasSshPassphrase: boolean
  amiHost: string | null
  amiPort: number
  amiUsername: string | null
  hasAmiSecret: boolean
  ariPort: number
  ariUsername: string | null
  hasAriPassword: boolean
  baseDomain: string
  asteriskVersion: string | null
  targetVersion: string
  maxTenants: number
  status: AsteriskServerStatus
  tlsFqdn: string | null
  tlsStatus: 'none' | 'active' | 'error'
  tlsIssuedAt: string | null
  tlsExpiresAt: string | null
  tlsLastError: string | null
  lastHealth: AsteriskHealthSnapshot | Record<string, never>
  lastHealthAt: string | null
  /** Last successful provisioning; Provision is offered only until then. */
  provisionedAt: string | null
  /** New self-service sign-ups may be placed on this server. */
  acceptsSignups: boolean
  sipSettings: AsteriskSipSettings
  tenantCount?: number
  createdAt: string
  updatedAt: string
}

/** A server's own Asterisk SIP settings (Servers > SIP Settings). */
export interface AsteriskSipSettings {
  udpPort: number
  tcpPort: number
  tlsPort: number
  /** Asterisk's HTTP TLS listener: WebRTC (WSS) and ARI over TLS. */
  wssPort: number
  rtpStart: number
  rtpEnd: number
  /** Public IP or hostname for NAT; empty when the server isn't behind NAT. */
  externalAddress: string
  /** Networks reached without NAT, in CIDR form. */
  localNets: string[]
  /** STUN server (host[:port]) Asterisk uses to find its public address for ICE; empty for none. */
  stunServer: string
}

/** Saved SIP settings next to what the box runs (null values: not found in its config files). */
export interface AsteriskSipSettingsView {
  settings: AsteriskSipSettings
  live: { [K in keyof AsteriskSipSettings]: AsteriskSipSettings[K] | null }
  inSync: boolean
  /** Set by a save: Asterisk restarted to apply transport changes. */
  restarted?: boolean
}

export interface AsteriskDnsVerifyResult {
  fqdn: string
  expectedIp: string
  resolvedIps: string[]
  matches: boolean
  error?: string | null
}

export interface AsteriskIssueCertResult {
  server: AsteriskServer
  health: AsteriskHealthSnapshot | null
}

export interface AsteriskAvailableServer {
  id: string
  name: string
  baseDomain: string
  status: AsteriskServerStatus
  tenantCount: number
  maxTenants: number
  hasCapacity: boolean
}

export interface AsteriskTenant {
  id: string
  accountId: string
  serverId: string
  tenantCode: number
  domain: string
  contextPrefix: string
  tenantIdTag: string
  limits: Record<string, unknown>
  status: AsteriskTenantStatus
  createdAt: string
  updatedAt: string
  server: {
    id: string
    name: string
    baseDomain: string
    status: AsteriskServerStatus
    asteriskVersion: string | null
  } | null
}

export interface AsteriskExtensionDevice {
  id: string
  tech: string
  sipUsername: string
  label: string
  ring: boolean
  hasSecret: boolean
  webrtc: boolean
  maxContacts: number
  codecs: string
  transport: string | null
  extra: Record<string, unknown>
  // Hardware phone bound to this SIP device (core DB link), surfaced read-only in the modal.
  linkedHardware?: { label: string; model: string | null; type: string } | null
}

export interface AsteriskExtension {
  id: string
  tenantId: string
  extension: string
  type: AsteriskExtensionType
  // Loose ref to a core app user assigned to a user-type extension; null otherwise.
  assignedUserId: string | null
  displayName: string
  email: string | null
  // The extension's site: a user extension's is its assigned user's; null = the account's primary site.
  siteId: string | null
  // Caller ID override (one of the tenant's numbers); null = its own number, else the route's
  // number, else its site's Main.
  outboundNumberId: string | null
  // The number this extension owns: a Direct number, or a Fax number for a fax extension.
  assignedNumberId: string | null
  voicemailEnabled: boolean
  // Voicemail options (see VOICEMAIL_OPTION_DEFAULTS).
  voicemailSkipPin: boolean
  voicemailSayCallerId: boolean
  voicemailEnvelope: boolean
  // Class of Service id (VitalPBX-style outbound permissions); null = tenant default class.
  cosId: string | null
  status: string
  createdAt: string
  updatedAt: string
  // Primary (desk) device; convenience accessor for the first non-webphone device.
  device: AsteriskExtensionDevice | null
  // VitalPBX model: an extension owns one OR MORE devices (desk + browser webphone).
  devices: AsteriskExtensionDevice[]
  // True when a dedicated "<base>-wp" WebRTC device exists for the browser phone.
  webphoneEnabled: boolean
}

/** Dialer credentials returned for an extension's webphone. */
export interface AsteriskWebphoneCredentials {
  wssUrl: string
  wsPath: string
  sipUri: string
  authUser: string
  password: string
  displayName: string
  deskExtension: string
  iceServers: RTCIceServer[]
  proxyToken: string
}

/**
 * A SIP device's transport. '' = Auto: Asterisk honors whatever the phone registers with, and
 * phones WiseCall provisions use the global provisioning default.
 */
export type AsteriskTransport = '' | SipTransport

export interface AsteriskExtensionsResponse {
  tenant: { id: string; domain: string; tenantIdTag: string }
  extensions: AsteriskExtension[]
}

export interface AsteriskExtensionInput {
  extension: string
  type?: AsteriskExtensionType
  assignedUserId?: string | null
  displayName?: string
  email?: string
  webrtc?: boolean
  transport?: AsteriskTransport
  sipSecret?: string
  siteId?: string | null
  outboundNumberId?: string | null
  assignedNumberId?: string | null
  voicemailEnabled?: boolean
  voicemailPin?: string
  voicemailSkipPin?: boolean
  voicemailSayCallerId?: boolean
  voicemailEnvelope?: boolean
  cosId?: string | null
}

/** Partial edit of an existing extension (all keys optional). */
export interface AsteriskExtensionUpdateInput {
  type?: AsteriskExtensionType
  assignedUserId?: string | null
  displayName?: string
  email?: string
  siteId?: string | null
  outboundNumberId?: string | null
  assignedNumberId?: string | null
  transport?: AsteriskTransport
  sipSecret?: string
  voicemailEnabled?: boolean
  voicemailPin?: string
  voicemailSkipPin?: boolean
  voicemailSayCallerId?: boolean
  voicemailEnvelope?: boolean
  cosId?: string | null
}

/** Per-user webphone launcher state (GET /integrations/asterisk/webphone/me). */
export interface AsteriskMyWebphone {
  enabled: boolean
  extensionId?: string
  deskExtension?: string
  name?: string
}

export interface AsteriskSecretReveal {
  sipUsername: string
  sipSecret: string
}

/** Input for adding an additional SIP device to an extension (VitalPBX multi-device). */
export interface AsteriskAddDeviceInput {
  label?: string
  transport?: AsteriskTransport
  sipSecret?: string
  ring?: boolean
}

/** Live registration presence per device, keyed by SIP username (e.g. "t1003-500"). */
export type AsteriskExtensionStatusMap = Record<string, { online: boolean; rttMs: number | null; ip?: string | null }>

// ---- Trunks (external SIP provider lines) ----------------------------------------------

export type AsteriskTrunkAuthMode = 'ip' | 'userpass'
export type AsteriskTrunkRegister = 'none' | 'send'

export type AsteriskTrunkScope = 'tenant' | 'system'

export interface AsteriskTrunk {
  id: string
  // scope/serverId are present for system (box-level) trunks; tenantId is null for those.
  scope?: AsteriskTrunkScope
  tenantId: string | null
  serverId?: string | null
  name: string
  tech: string
  sipServer: string
  sipServerPort: number
  authMode: AsteriskTrunkAuthMode
  authUsername: string
  register: AsteriskTrunkRegister
  fromDomain: string
  fromUser: string
  matchHosts: string
  codecs: string
  transport: string | null
  expiration: number
  qualifyFrequency: number
  maxChannels: number | null
  context: string
  disabled: boolean
  extra: Record<string, unknown>
  hasAuthPassword: boolean
  // Only present on the "available system trunks" list: whether this tenant is connected.
  connected?: boolean
  createdAt: string
  updatedAt: string
}

export interface AsteriskTrunksResponse {
  tenant: { id: string; domain: string; tenantIdTag: string }
  // Owned trunks (scope='tenant') plus connected system trunks (scope='system').
  trunks: AsteriskTrunk[]
}

/** The box's system trunks available to the tenant, each flagged with `connected`. */
export interface AsteriskAvailableSystemTrunksResponse {
  trunks: AsteriskTrunk[]
}

/** Create/update payload for a trunk. All optional on update (PATCH is partial). */
export interface AsteriskTrunkInput {
  name?: string
  sipServer?: string
  sipServerPort?: number
  authMode?: AsteriskTrunkAuthMode
  authUsername?: string
  authPassword?: string
  register?: AsteriskTrunkRegister
  fromDomain?: string
  fromUser?: string
  matchHosts?: string
  codecs?: string
  transport?: AsteriskTransport
  expiration?: number
  qualifyFrequency?: number
  maxChannels?: number | null
  context?: string
  disabled?: boolean
}

export interface AsteriskTrunkSecretReveal {
  name: string
  authUsername: string
  authPassword: string
}

/**
 * Live trunk status, keyed by trunk id. `registration` is the outbound-registration state
 * for register trunks (e.g. "Registered", "Rejected", "Unregistered") or null for IP trunks
 * (which are judged purely by qualify reachability).
 */
export type AsteriskTrunkStatus = { online: boolean; rttMs: number | null; registration: string | null }
export type AsteriskTrunkStatusMap = Record<string, AsteriskTrunkStatus>

// ---- Outbound routes (native Asterisk dial patterns -> ordered trunks) -----------------

/** One dial pattern: prepend / prefix / match. No CID — CoS handles access. */
export interface AsteriskOutboundRoutePattern {
  id?: string
  prepend: string
  prefix: string
  matchPattern: string
  seq?: number
}

export interface AsteriskOutboundRoute {
  id: string
  tenantId: string
  name: string
  // Caller ID (one of the tenant's numbers); null = the tenant's Main number.
  outboundNumberId: string | null
  seq: number
  patterns: AsteriskOutboundRoutePattern[]
  // Ordered trunk ids (seq = failover priority).
  trunkIds: string[]
  createdAt: string
  updatedAt: string
}

export interface AsteriskOutboundRoutesResponse {
  tenant: { id: string; domain: string; tenantIdTag: string }
  routes: AsteriskOutboundRoute[]
}

export interface AsteriskOutboundRouteInput {
  name?: string
  outboundNumberId?: string | null
  patterns?: Array<{ prepend?: string; prefix?: string; matchPattern: string }>
  trunkIds?: string[]
}

// ---- Inbound routes (DID -> extension|mailbox|ring group|hangup) -------------------------------

export interface AsteriskInboundRoute {
  id: string
  tenantId: string
  did: string
  cid: string
  description: string
  destType: DestinationType
  destValue: string
  createdAt: string
  updatedAt: string
}

/** The inbound route a routed number creates (managed on the Numbers page). */
export interface NumberInboundRoute {
  numberId: string
  /** E.164, as stored on the number. */
  number: string
  type: PhoneNumberType
  label: string
  /** The digits the dialplan matches. */
  did: string
  destType: DestinationType
  /** Extension (for a mailbox too) or ring group number, '' for 'hangup'. */
  destValue: string
}

export interface AsteriskInboundRoutesResponse {
  tenant: { id: string; domain: string; tenantIdTag: string }
  routes: AsteriskInboundRoute[]
  numberRoutes: NumberInboundRoute[]
}

export interface AsteriskInboundRouteInput {
  did?: string
  cid?: string
  description?: string
  destType?: DestinationType
  destValue?: string
}

// ---- Class of Service (VitalPBX-style per-extension outbound permissions) ---------------

export interface AsteriskCos {
  id: string
  tenantId: string
  name: string
  slug: string
  isDefault: boolean
  // Ordered allowed-route ids (empty for the default class, which implicitly allows all).
  routeIds: string[]
  createdAt: string
  updatedAt: string
}

export interface AsteriskCosResponse {
  tenant: { id: string; domain: string; tenantIdTag: string }
  classes: AsteriskCos[]
}

export interface AsteriskCosInput {
  name?: string
  routeIds?: string[]
}

export interface AsteriskServerInput {
  name: string
  sshHost: string
  sshPort?: number
  sshUsername?: string
  sshPrivateKey?: string
  sshPassphrase?: string
  amiHost?: string
  amiPort?: number
  amiUsername?: string
  amiSecret?: string
  ariPort?: number
  ariUsername?: string
  ariPassword?: string
  baseDomain?: string
  targetVersion?: string
  maxTenants?: number
}

/** Current account's Asterisk tenant (null when none exists). */
export interface AsteriskTenantContext {
  tenant: AsteriskTenant | null
}

export interface AsteriskWebphoneGlobalConfig {
  wsPath: string
  signalingWssUrl: string
  stunUrls: string[]
  turnConfigured: boolean
  turnUrl: string
  rtpStart: number
  rtpEnd: number
  proxyPublicIp: string
}

/**
 * Box-level SYSTEM trunks for an Asterisk server (shared SIP provider lines usable by any
 * tenant on that box). Admin-only (asterisk_servers.*), so these call the server-scoped
 * endpoints directly — no account scoping, mirroring use-asterisk-firewall.
 */

export interface ServerTrunksResponse {
  server: { id: string; name: string }
  trunks: AsteriskTrunk[]
}

/**
 * A tenant phone number (E.164). Inbound calls go to `destType` (null = not routed), with
 * `extensionId` set for 'extension' and the voicemail types, and `ringGroupId` for
 * 'ring_group'. Non-fax numbers can be picked as caller ID.
 */
export interface PhoneNumber {
  id: string
  tenantId: string
  number: string
  label: string
  siteId: string | null
  type: PhoneNumberType
  destType: DestinationType | null
  extensionId: string | null
  ringGroupId: string | null
  // Extensions and outbound routes whose outbound caller ID resolves to this number.
  callerIdFor: {
    extensions: Array<{ id: string; extension: string; displayName: string }>
    routes: Array<{ id: string; name: string }>
  }
  createdAt: string
  updatedAt: string
}

export interface NumbersListResponse {
  tenant: { id: string; domain: string; tenantIdTag: string }
  numbers: PhoneNumber[]
}

export interface PhoneNumberInput {
  number: string
  label: string
  siteId: string | null
  type: PhoneNumberType
  destType: DestinationType | null
  extensionId: string | null
  ringGroupId: string | null
}

/**
 * A number in the tenant's dial plan that rings its member extensions (in `memberIds`
 * order for Hunt), then sends unanswered calls to an extension or its mailbox, another group,
 * or hangup.
 */
export interface RingGroup {
  id: string
  tenantId: string
  /** Fixed once created. */
  number: string
  name: string
  siteId: string | null
  strategy: RingGroupStrategy
  ringTime: number
  cidPrefix: string
  skipBusy: boolean
  noAnswerDestType: DestinationType
  noAnswerExtensionId: string | null
  noAnswerRingGroupId: string | null
  memberIds: string[]
  createdAt: string
  updatedAt: string
}

export interface RingGroupsListResponse {
  ringGroups: RingGroup[]
}

/** Create sends `number`; updates leave it out. */
export interface RingGroupInput {
  number?: string
  name: string
  siteId: string | null
  strategy: RingGroupStrategy
  ringTime: number
  cidPrefix: string
  skipBusy: boolean
  noAnswerDestType: DestinationType
  noAnswerExtensionId: string | null
  noAnswerRingGroupId: string | null
  memberIds: string[]
}
