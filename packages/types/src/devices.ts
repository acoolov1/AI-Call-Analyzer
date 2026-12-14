// Hardware devices (phones / ATAs), line keys and provisioning settings.

import type { AtaSipTransport, SipTransport } from './catalog'

export interface LineKeyConfig {
  type: 'line' | 'blf' | 'disabled'
  label?: string
  value?: string
  account?: number
}

export interface DeviceAssignment {
  extNumber: string
  accountIndex: number
  extName?: string | null
}

export interface AtaPort {
  port: number
  ext_number: string
  type: string
  password: string
  name: string
  notes: string
}

export interface Device {
  id: string
  userId: string | null
  accountId: string | null
  siteId: string | null
  type: 'phone' | 'ata'
  make: string | null
  label: string | null
  mac: string
  model: string | null
  webLogin: string | null
  sipDomain?: string | null
  webPassword: string | null
  lineKeys: LineKeyConfig[]
  ataPorts: AtaPort[] | null
  autoDialPorts: string | null
  /** ATAs only: the transport their port devices share ('' = global default, 'mixed' when they differ). */
  ataTransport?: '' | SipTransport | 'mixed'
  assignments?: DeviceAssignment[]
  assignedExtensions?: string[]
  lastProvision?: null | {
    status: string
    remoteIp: string
    createdAt: string
    extensions: string[]
  }
  createdAt: string | null
  updatedAt: string | null
}

export interface DevicesListResponse {
  totalCount: number
  devices: Device[]
}

export interface CreateDeviceParams {
  siteId?: string
  type?: 'phone' | 'ata'
  make?: string
  label?: string
  mac: string
  model?: string
  webLogin?: string
  sipDomain?: string | null
  webPassword?: string
  lineKeys?: LineKeyConfig[]
  ataPorts?: AtaPort[]
  autoDialPorts?: string | null
  /** ATAs only: set on every port's device ('' = global default); leave out to keep them as they are. */
  ataTransport?: '' | AtaSipTransport
  assignedExtensions?: string[]
  assignments?: DeviceAssignment[]
}

export interface UpdateDeviceParams extends Partial<CreateDeviceParams> {
  deviceId: string
}

export interface GlobalProvisionSettingsResponse {
  provisionSettings: ProvisionSettings
}

/**
 * How provisioned phones reach Asterisk: each transport's port, and the transport for devices
 * left on Auto. Set on the Yealink provisioning page.
 */
export interface PhoneTransports {
  defaultTransport: SipTransport
  ports: Record<SipTransport, number>
}

export interface ProvisionSettings {
  enabled: boolean;
  sipHost: string;
  defaultTransport: SipTransport;
  sipPorts: Record<SipTransport, number>;
  defaultLineKeys: boolean[];
  defaultWebPassword: string;
  voicemailCode: string;
  authUsername: string;
  authPassword: string;
  firmwareUrl: string;
}
