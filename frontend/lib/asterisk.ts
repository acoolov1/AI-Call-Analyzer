// Shared types for the Asterisk integration (Phase 1).

export type AsteriskServerStatus = 'new' | 'provisioning' | 'online' | 'degraded' | 'offline'
export type AsteriskTenantStatus = 'provisioning' | 'active' | 'error' | 'disabled'

export interface AsteriskHealthCheck {
  ok: boolean
  error?: string
  detected?: string | null
  target?: string
  matchesTarget?: boolean
  version?: string | null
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
    ari?: AsteriskHealthCheck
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
  tenantCount?: number
  createdAt: string
  updatedAt: string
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
}

/** FreePBX-parity extension types (type grouping + per-type permissions). */
export type AsteriskExtensionType = 'user' | 'department' | 'common_area' | 'room'
export const ASTERISK_EXTENSION_TYPES: AsteriskExtensionType[] = ['user', 'department', 'common_area', 'room']

export interface AsteriskExtension {
  id: string
  tenantId: string
  extension: string
  type: AsteriskExtensionType
  // Loose ref to a core (Supabase) app user assigned to a user-type extension; null otherwise.
  assignedUserId: string | null
  displayName: string
  email: string | null
  outboundCid: string | null
  voicemailEnabled: boolean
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

/** Dialer credentials returned for an extension's webphone (mirrors the FreePBX shape). */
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

export interface AsteriskConnectionInfo {
  sipDomain: string
  host: string
  wssUrl: string
  transports: { udp: number; tcp: number; tls: number; wss: number }
}

/** Per-extension SIP transport choice. '' = Auto (honor whatever the device registered with). */
export type AsteriskTransport = '' | 'udp' | 'tcp' | 'tls'

export interface AsteriskExtensionsResponse {
  tenant: { id: string; domain: string; tenantIdTag: string; connection?: AsteriskConnectionInfo }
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
  outboundCid?: string
  voicemailEnabled?: boolean
  voicemailPin?: string
}

/** Partial edit of an existing extension (FreePBX edit form; all keys optional). */
export interface AsteriskExtensionUpdateInput {
  type?: AsteriskExtensionType
  assignedUserId?: string | null
  displayName?: string
  email?: string
  outboundCid?: string
  transport?: AsteriskTransport
  sipSecret?: string
  voicemailEnabled?: boolean
  voicemailPin?: string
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
export type AsteriskExtensionStatusMap = Record<string, { online: boolean; rttMs: number | null }>

// ---- Trunks (external SIP provider lines; FreePBX/VitalPBX trunk model) ----------------

export type AsteriskTrunkAuthMode = 'ip' | 'userpass'
export type AsteriskTrunkRegister = 'none' | 'send'

export interface AsteriskTrunk {
  id: string
  tenantId: string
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
  outboundCid: string
  context: string
  disabled: boolean
  extra: Record<string, unknown>
  hasAuthPassword: boolean
  createdAt: string
  updatedAt: string
}

export interface AsteriskTrunksResponse {
  tenant: { id: string; domain: string; tenantIdTag: string }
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
  outboundCid?: string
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
