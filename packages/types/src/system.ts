// System Monitor shapes: host metrics, database, filesystem, firewall, Asterisk server ops.

export interface SystemMetrics {
  timestamp: number;
  cpu: {
    usage: number;
    cores: number;
    loadAverage: number[];
    status: 'healthy' | 'warning' | 'critical';
  };
  memory: {
    total: number;
    used: number;
    free: number;
    percentUsed: number;
    status: 'healthy' | 'warning' | 'critical';
    process: {
      rss: number;
      heapTotal: number;
      heapUsed: number;
      external: number;
    };
  };
  disk: {
    total: string;
    used: string;
    available: string;
    percentUsed: number;
    status: 'healthy' | 'warning' | 'critical';
  };
  swap: {
    total: number;
    used: number;
    free: number;
  };
  logs: {
    totalBytes: number;
    files: Array<{ label: string; path: string; bytes: number }>;
    rotation: {
      maxSize: string;
      retain: number | null;
      compress: boolean;
      rotatedFiles: number;
    } | null;
  };
  processes: Array<{
    user: string;
    pid: string;
    cpu: number;
    mem: number;
    command: string;
  }>;
  services: {
    backend: {
      status: string;
      message: string;
      uptime?: number;
    };
    frontend: {
      status: string;
      message: string;
    };
    database: {
      status: string;
      message: string;
      connections?: number;
    };
  };
  network: {
    interfaces: string[];
    connections: number;
  };
  uptime: {
    seconds: number;
    formatted: string;
  };
}

export type SystemMetricsHistoryPoint = {
  hour: string | null;
  cpu: number;
  memory: number;
  disk: number;
};

type Status = 'healthy' | 'warning' | 'critical' | 'error' | 'unknown';

export interface DatabaseTable {
  schema: string;
  name: string;
  rows: number;
  sizeBytes: number;
  sizePretty: string;
  columns: number;
}

export interface DatabaseSchema {
  name: string;
  tableCount: number;
  sizeBytes: number;
  tables: DatabaseTable[];
}

export interface DatabaseMetrics {
  timestamp: number;
  status: Status;
  server: {
    name: string;
    version: string;
    uptimeSeconds: number;
    uptimeFormatted: string;
    sizeBytes: number;
    sizePretty: string;
  };
  connections: {
    active: number;
    idle: number;
    total: number;
    max: number;
    percentUsed: number;
    status: Status;
  };
  performance: {
    cacheHitRatio: number;
    cacheStatus: Status;
    commits: number;
    rollbacks: number;
    rollbackRatio: number;
    deadlocks: number;
    tempFiles: number;
    tempBytes: number;
    longestQuerySeconds: number;
  };
  security: {
    listenAddresses: string;
    localhostOnly: boolean;
    ssl: boolean;
    nonLocalConnections: string[];
    superusers: string[];
    loginRoles: number;
    extensions: string[];
    rlsEnabledTables: number;
    status: Status;
    findings: string[];
  };
  schemas: DatabaseSchema[];
}

export interface TableColumn {
  name: string;
  type: string;
  nullable: boolean;
  default: string | null;
  isPrimaryKey: boolean;
  references: string | null;
}

export interface TableIndex {
  name: string;
  definition: string;
  unique: boolean;
}

export interface TableDetail {
  schema: string;
  table: string;
  columns: TableColumn[];
  indexes: TableIndex[];
}

export interface FsTopLevel {
  name: string;
  sizeBytes: number;
}

export interface FsRecentFile {
  path: string;
  sizeBytes: number;
  modified: string;
}

export interface FilesystemMetrics {
  timestamp: number;
  root: string;
  totalBytes: number;
  sourceBytes: number;
  dependencyBytes: number;
  fileCount: number;
  dirCount: number;
  topLevel: FsTopLevel[];
  recentFiles: FsRecentFile[];
  disk: {
    totalBytes: number;
    usedBytes: number;
    availBytes: number;
    percentUsed: number;
  };
}

export interface FsEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  sizeBytes: number | null;
  modified: string | null;
  childCount: number | null;
  heavy: boolean;
}

export interface FsDirListing {
  path: string;
  parent: string | null;
  restricted: boolean;
  entries: FsEntry[];
}

export interface FirewallWhitelistEntry {
  ip: string
  allPorts: boolean
  port: number | null
  proto: 'tcp' | 'udp' | 'both' | null
  comment: string
}

export interface FirewallPortEntry {
  port: number
  proto: 'tcp' | 'udp' | 'both'
  protected: boolean
  comment: string
}

export interface FirewallOtherRule {
  to: string
  action: string
  direction: string
  from: string
  comment: string
}

export interface FirewallStatus {
  active: boolean
  defaults: { incoming: string | null; outgoing: string | null }
  logging: string | null
  whitelist: FirewallWhitelistEntry[]
  ports: FirewallPortEntry[]
  other: FirewallOtherRule[]
  protectedPorts: number[]
  sshGraceSeconds: number
}

export interface FirewallWhitelistPayload {
  ip: string
  action: 'add' | 'remove'
  scope: 'all' | 'port'
  port?: number
  proto?: 'tcp' | 'udp' | 'both'
  description?: string
}

export interface BoxFirewallWhitelistEntry {
  ip: string
  allPorts: boolean
  port: number | null
  portSpec: string | null
  proto: 'tcp' | 'udp' | 'both' | null
  comment: string
  protected: boolean
}

export interface BoxFirewallPortEntry {
  port: number | null
  portSpec: string
  proto: 'tcp' | 'udp' | 'both'
  protected: boolean
  comment: string
}

export interface BoxFirewallOtherRule {
  to: string
  action: string
  direction: string
  from: string
  comment: string
}

export interface BoxFirewallStatus {
  active: boolean
  defaults: { incoming: string | null; outgoing: string | null }
  logging: string | null
  whitelist: BoxFirewallWhitelistEntry[]
  ports: BoxFirewallPortEntry[]
  other: BoxFirewallOtherRule[]
  protectedPorts: number[]
  protectedIps: string[]
  wisecallIp: string | null
}

export interface BoxFirewallWhitelistPayload {
  ip: string
  action: 'add' | 'remove'
  scope: 'all' | 'port'
  portSpec?: string
  proto?: 'tcp' | 'udp' | 'both'
  description?: string
}

export interface BoxFirewallPortPayload {
  portSpec: string
  proto: 'tcp' | 'udp' | 'both'
  action: 'open' | 'close'
  description?: string
}

export interface BoxFail2banJail {
  name: string
  enabled: boolean
  currentlyBanned: number
  totalBanned: number
  currentlyFailed: number
  totalFailed: number
  bannedIps: string[]
}

export interface BoxFail2banSettings {
  bantime: number | null
  findtime: number | null
  maxretry: number | null
}

export interface BoxFail2banWhitelistEntry {
  ip: string
  protected: boolean
}

export interface BoxFail2banStatus {
  active: boolean
  logPath: string
  jail: BoxFail2banJail
  settings: BoxFail2banSettings
  whitelist: BoxFail2banWhitelistEntry[]
  protectedIps: string[]
  wisecallIp: string | null
}

export interface BoxFail2banUnbanPayload {
  ip: string
}

export interface BoxFail2banWhitelistPayload {
  ip: string
  action: 'add' | 'remove'
}

export interface BoxFail2banSettingsPayload {
  bantime?: number
  findtime?: number
  maxretry?: number
}

export interface ServerLogArchive {
  name: string
  sizeBytes: number | null
  mtime: number | null
}

export interface ServerLogEntry {
  key: string
  name: string
  kind: 'asterisk-file' | 'os-file' | 'journal'
  levels: string
  liveBytes: number | null
  totalBytes: number | null
  archives: ServerLogArchive[]
  mtime: number | null
}

export interface ServerLogDebug {
  enabled: boolean
  levels: string
}

export interface ServerLogRotation {
  present: boolean
  managed: boolean
  sizeMB: number | null
  keep: number | null
}

export interface ServerLogsResponse {
  logDir: string
  logDirSizeBytes: number | null
  logs: ServerLogEntry[]
  debug: ServerLogDebug
  rotation: ServerLogRotation
  alertBytes: number
}

export interface ServerResources {
  /** CPU busy % over a one-second sample. */
  cpuPct: number | null
  loadavg: [number | null, number | null, number | null]
  cores: number | null
  cpuModel: string | null
  mem: { total: number | null; used: number | null; available: number | null }
  swap: { total: number | null; used: number | null }
  disk: { total: number | null; used: number | null; available: number | null; usePct: number | null; mount: string }
  uptimeSeconds: number | null
}

export interface ServerProcess {
  pid: number
  command: string
  cpu: number | null
  mem: number | null
}

/** Aggregated, cheap per-server status that drives the collapsed section dots on the card. */
export interface ServerSectionStatus {
  timezone: string | null
  /** Amber when load, memory or disk is past the limits; warnings say which. */
  resources: { state: 'on' | 'warn' | 'off'; warnings: string[] }
  firewall: { active: boolean }
  fail2ban: { active: boolean }
  logs: { state: 'on' | 'warn' | 'off' }
  /** The box runs the saved SIP settings; null when it couldn't be read. */
  sip: { inSync: boolean | null }
  trunks: { enabledTotal: number; online: number; state: 'on' | 'warn' | 'off' | 'none' }
}
