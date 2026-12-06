// Hardware devices (phones / ATAs), line keys and provisioning settings.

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
  sipPort: number | null
  transportType: number | null
  webPassword: string | null
  lineKeys: LineKeyConfig[]
  ataPorts: AtaPort[] | null
  autoDialPorts: string | null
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
  sipPort?: number | null
  transportType?: number | null
  webPassword?: string
  lineKeys?: LineKeyConfig[]
  ataPorts?: AtaPort[]
  autoDialPorts?: string | null
  assignedExtensions?: string[]
  assignments?: DeviceAssignment[]
}

export interface UpdateDeviceParams extends Partial<CreateDeviceParams> {
  deviceId: string
}

export interface YealinkProvision {
  id: string;
  userId: string;
  extensionId: string;
  macAddress: string;
  sipPort: number;
  transportType: number;
  lineKeys: LineKeyConfig[];
  deviceModel?: string | null;
  hasWebPassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertProvisionParams {
  extensionId: string;
  macAddress: string;
  sipPort?: number;
  transportType?: number;
  lineKeys?: LineKeyConfig[];
  webPassword?: string;
}

export interface GlobalProvisionSettingsResponse {
  provisionSettings: ProvisionSettings
}

export interface ProvisionSettings {
  enabled: boolean;
  sipHost: string;
  defaultSipPort: number;
  defaultTransport: number;
  defaultLineKeys: boolean[];
  defaultWebPassword: string;
  voicemailCode: string;
  authUsername: string;
  authPassword: string;
  firmwareUrl: string;
}
