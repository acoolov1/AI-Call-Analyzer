import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';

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

export function useDatabaseMetrics() {
  return useQuery<DatabaseMetrics>({
    queryKey: ['database-metrics'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/database');
      return data;
    },
    refetchInterval: false,
    staleTime: 30000,
    retry: 2,
  });
}

export function useDatabaseTable(schema: string | null, table: string | null) {
  return useQuery<TableDetail>({
    queryKey: ['database-table', schema, table],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/v1/admin/database/table', {
        params: { schema, table },
      });
      return data;
    },
    enabled: !!schema && !!table,
    staleTime: 60000,
    retry: 1,
  });
}
