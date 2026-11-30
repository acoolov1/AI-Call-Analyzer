import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { Interaction, InteractionStats } from '@/types/interaction';
import { buildApiUrl } from '@/lib/api-helpers';

type CallsQueryOptions = {
  limit?: number;
  offset?: number;
  status?: string;
  userId?: string | null;
  accountId?: string | null;
  startDate?: string | null;
  endDate?: string | null;
};

type AdminScope = {
  userId?: string | null;
  accountId?: string | null;
};

function toScopedUrl(path: string, scope?: AdminScope) {
  return buildApiUrl(path, scope);
}

// Fetch single call
export function useInteraction(id: string) {
  return useQuery<Interaction>({
    queryKey: ['interaction', id],
    queryFn: async () => {
      const { data } = await apiClient.get(`/api/v1/interactions/${id}`);
      return data.data;
    },
    enabled: !!id,
  });
}

// Fetch stats
export function useStats(scope?: AdminScope, options?: { enabled?: boolean }) {
  return useQuery<InteractionStats>({
    queryKey: ['stats', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/stats', scope);
      const { data } = await apiClient.get(url);
      return data.data;
    },
    enabled: options?.enabled ?? true,
  });
}

export function useFreepbxTestConnection() {
  return useMutation({
    mutationFn: async () => {
      const { data } = await apiClient.post('/api/v1/integrations/freepbx/test');
      return data.data;
    },
  });
}

export function useFreepbxCdrTestConnection() {
  return useMutation({
    mutationFn: async (userId?: string | null) => {
      const url = userId ? `/api/v1/integrations/freepbx/cdr/test?userId=${encodeURIComponent(userId)}` : '/api/v1/integrations/freepbx/cdr/test';
      const { data } = await apiClient.post(url);
      return data.data;
    },
  });
}

export function useSshStatus(enabled: boolean, scope?: AdminScope) {
  return useQuery({
    queryKey: ['freepbx-ssh-status', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/ssh-status', scope);
      const { data } = await apiClient.get(url);
      return data.data as { ok: boolean; reason?: string };
    },
    enabled,
  });
}

// --- Webphone (WebRTC softphone) ---
export type WebphoneCheckStatus = 'pass' | 'fail' | 'warn';
export interface WebphoneCheck {
  id: string;
  label: string;
  status: WebphoneCheckStatus;
  detail: string | null;
}
export interface WebphoneDiagnosis {
  extension: string;
  host: string;
  wsPort: number;
  wsTls: boolean;
  provisioned: boolean;
  provisionedAt: string | null;
  enabled: boolean;
  pairEnabled?: boolean;
  pairedExtension?: string | null;
  checks: WebphoneCheck[];
}

export interface FreepbxExtensionSummary {
  extensionId: string;
  name: string | null;
}

export function useWebphoneDiagnose(enabled: boolean, scope?: AdminScope) {
  return useQuery({
    queryKey: ['webphone-diagnose', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/webphone/diagnose', scope);
      const { data } = await apiClient.get(url);
      return data.data as WebphoneDiagnosis;
    },
    enabled,
  });
}

export function useWebphoneProvision(scope?: AdminScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body?: { extension?: string }) => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/webphone/provision', scope);
      const { data } = await apiClient.post(url, body || {});
      return data.data as { success: boolean; extension: string; steps: Array<{ step: string; ok: boolean; detail?: string }> };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-settings'] });
      queryClient.invalidateQueries({ queryKey: ['webphone-diagnose'] });
    },
  });
}

export function useWebphoneDeprovision(scope?: AdminScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/webphone/deprovision', scope);
      const { data } = await apiClient.post(url, {});
      return data.data as { success: boolean; steps?: Array<{ step: string; ok: boolean; detail?: string }> };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-settings'] });
      queryClient.invalidateQueries({ queryKey: ['webphone-diagnose'] });
    },
  });
}

export function useWebphonePair(scope?: AdminScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: { deskExtension: string }) => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/webphone/pair', scope);
      const { data } = await apiClient.post(url, body);
      return data.data as { success: boolean; deskExtension: string; deskName?: string; steps: Array<{ step: string; ok: boolean; detail?: string }> };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-settings'] });
      queryClient.invalidateQueries({ queryKey: ['webphone-diagnose'] });
    },
  });
}

export function useWebphoneUnpair(scope?: AdminScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/webphone/unpair', scope);
      const { data } = await apiClient.post(url, {});
      return data.data as { success: boolean; steps: Array<{ step: string; ok: boolean; detail?: string }> };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-settings'] });
      queryClient.invalidateQueries({ queryKey: ['webphone-diagnose'] });
    },
  });
}

export function useFreepbxExtensionsList(enabled: boolean, scope?: AdminScope) {
  return useQuery({
    queryKey: ['freepbx-extensions-list', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/extensions/list', scope);
      const { data } = await apiClient.get(url);
      return (data.data?.extensions || []) as FreepbxExtensionSummary[];
    },
    enabled,
  });
}

export function usePbxTimezone(enabled: boolean, scope?: AdminScope) {
  return useQuery({
    queryKey: ['freepbx-pbx-timezone', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/pbx-timezone', scope);
      const { data } = await apiClient.get(url);
      return data.data as { timezone: string | null; reason?: string };
    },
    enabled,
  });
}

export function useCdrTimezone(enabled: boolean, scope?: AdminScope) {
  return useQuery({
    queryKey: ['freepbx-cdr-timezone', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/cdr-timezone', scope);
      const { data } = await apiClient.get(url);
      return data.data as {
        timezone: string | null;
        storedTimezone?: string | null;
        offsetMinutes?: number | null;
        abbreviation?: string | null;
        reason?: string;
        source?: string | null;
      };
    },
    enabled,
  });
}

export function useSetPbxTimezone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ timezone, ...scope }: { timezone: string; userId?: string | null; accountId?: string | null }) => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/set-pbx-timezone', scope);
      const { data } = await apiClient.post(url, { timezone });
      return data.data as { timezone: string };
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['freepbx-pbx-timezone', variables.userId || null, variables.accountId || null] });
    },
  });
}

export function useFreepbxSshTestConnection() {
  return useMutation({
    mutationFn: async (userId?: string | null) => {
      const url = userId ? `/api/v1/integrations/freepbx/test-ssh?userId=${encodeURIComponent(userId)}` : '/api/v1/integrations/freepbx/test-ssh';
      const { data } = await apiClient.post(url);
      return data.data;
    },
  });
}

export function useCdrInteractions(
  page: number = 1,
  limit: number = 50,
  scope?: AdminScope,
  options?: {
    startDate?: string | null;
    endDate?: string | null;
    direction?: 'inbound' | 'outbound' | null;
    booking?: 'Booked' | 'Not Booked' | 'Rescheduled' | 'Canceled' | 'unknown' | null;
    sentiment?: 'positive' | 'neutral' | 'negative' | 'unknown' | null;
    notAnswered?: boolean;
    search?: string | null;
    enabled?: boolean;
  }
) {
  return useQuery({
    queryKey: [
      'cdr-calls',
      page,
      limit,
      scope?.userId || null,
      scope?.accountId || null,
      options?.startDate,
      options?.endDate,
      options?.direction,
      options?.booking,
      options?.sentiment,
      options?.notAnswered,
      options?.search,
    ],
    queryFn: async () => {
      const params: any = { page, limit };
      if (scope?.userId) params.userId = scope.userId;
      if (scope?.accountId) params.accountId = scope.accountId;
      if (options?.startDate) params.startDate = options.startDate;
      if (options?.endDate) params.endDate = options.endDate;
      if (options?.direction) params.direction = options.direction;
      if (options?.booking) params.booking = options.booking;
      if (options?.sentiment) params.sentiment = options.sentiment;
      if (options?.notAnswered) params.notAnswered = true;
      if (options?.search && String(options.search).trim()) params.search = String(options.search).trim();
      const { data } = await apiClient.get('/api/v1/cdr-interactions', {
        params,
      });
      return data;
    },
    placeholderData: keepPreviousData,
    enabled: options?.enabled ?? true,
  });
}

export function useCdrSync(scope?: AdminScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/cdr/sync', scope);
      const { data } = await apiClient.post(url);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cdr-calls'] });
      queryClient.invalidateQueries({ queryKey: ['cdr-status'] });
    },
  });
}

export type RunRetentionNowResult = {
  ok: boolean;
  candidateFiles?: number;
  markedCalls?: number;
  retentionDays?: number;
  basePath?: string;
  keepFromYmdPath?: string;
  retention_last_run_at?: string;
  retention_next_run_at?: string;
};

export function useRunRetentionNow(scope?: AdminScope) {
  const queryClient = useQueryClient();
  return useMutation<RunRetentionNowResult>({
    mutationFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/retention/run-now', scope);
      const { data } = await apiClient.post(url);
      return data.data as RunRetentionNowResult;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-settings'] });
      queryClient.invalidateQueries({ queryKey: ['cdr-calls'] });
    },
  });
}

export function useCdrStatus(scope?: AdminScope, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['cdr-status', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/integrations/freepbx/cdr/status', scope);
      const { data } = await apiClient.get(url);
      return data;
    },
    enabled: options?.enabled ?? true,
  });
}

// Delete single call
export function useDeleteInteraction(scope?: AdminScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const url = buildApiUrl(`/api/v1/interactions/${id}`, scope);
      const { data } = await apiClient.delete(url);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cdr-calls'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useBulkDeleteInteractions(scope?: AdminScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (callIds: string[]) => {
      const url = buildApiUrl('/api/v1/interactions/bulk/delete', scope);
      const { data } = await apiClient.delete(url, {
        data: { callIds },
      });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cdr-calls'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useSetupGraphql() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params?: { name?: string; scopes?: string; tls?: boolean; port?: number; userId?: string | null; accountId?: string | null }) => {
      const { userId, accountId, ...body } = params || {};
      const url = toScopedUrl('/api/v1/integrations/freepbx/setup-graphql', { userId, accountId });
      const { data } = await apiClient.post(url, body);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user'] });
      queryClient.invalidateQueries({ queryKey: ['freepbx-graphql-apps'] });
    },
  });
}

export function useDeleteGraphqlApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: { client_id: string; userId?: string | null; accountId?: string | null }) => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/delete-graphql-app', { userId: params.userId, accountId: params.accountId });
      const { data } = await apiClient.delete(url, { data: { client_id: params.client_id } });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['freepbx-graphql-apps'] });
      queryClient.invalidateQueries({ queryKey: ['user'] });
    },
  });
}

export function useConnectGraphqlApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: { client_id: string; tls?: boolean; port?: number; userId?: string | null; accountId?: string | null }) => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/connect-graphql-app', { userId: params.userId, accountId: params.accountId });
      const { data } = await apiClient.post(url, { client_id: params.client_id, tls: params.tls, port: params.port });
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['freepbx-graphql-apps'] });
      queryClient.invalidateQueries({ queryKey: ['user'] });
    },
  });
}

export function useSetupMysqlCdr() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params?: { username?: string; database?: string; userId?: string | null; accountId?: string | null }) => {
      const { userId, accountId, ...body } = params || {};
      const url = toScopedUrl('/api/v1/integrations/freepbx/setup-mysql-cdr', { userId, accountId });
      const { data } = await apiClient.post(url, body);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user'] });
      queryClient.invalidateQueries({ queryKey: ['freepbx-mysql-users'] });
    },
  });
}

export function useDeleteMysqlUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: { user: string; host: string; userId?: string | null; accountId?: string | null }) => {
      const { userId, accountId, ...body } = params;
      const url = toScopedUrl('/api/v1/integrations/freepbx/delete-mysql-user', { userId, accountId });
      const { data } = await apiClient.delete(url, { data: body });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['freepbx-mysql-users'] });
      queryClient.invalidateQueries({ queryKey: ['user'] });
    },
  });
}

export function useConnectMysqlUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: { user: string; host: string; password: string; port?: number; database?: string; userId?: string | null; accountId?: string | null }) => {
      const { userId, accountId, ...body } = params;
      const url = toScopedUrl('/api/v1/integrations/freepbx/connect-mysql-user', { userId, accountId });
      const { data } = await apiClient.post(url, body);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['freepbx-mysql-users'] });
      queryClient.invalidateQueries({ queryKey: ['user'] });
    },
  });
}

export function useListGraphqlApps(enabled: boolean, scope?: AdminScope) {
  return useQuery({
    queryKey: ['freepbx-graphql-apps', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/list-graphql-apps', scope);
      const { data } = await apiClient.get(url);
      return { apps: data.data.apps as { client_id: string; client_secret: string; name: string; description: string; grant_type: string; allowed_scopes: string }[], active_connection_ok: data.data.active_connection_ok as boolean | null };
    },
    enabled,
  });
}

export function useListMysqlUsers(enabled: boolean, scope?: AdminScope) {
  return useQuery({
    queryKey: ['freepbx-mysql-users', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/list-mysql-users', scope);
      const { data } = await apiClient.get(url);
      return {
        users: data.data.users as { user: string; host: string }[],
        active_connection_ok: data.data.active_connection_ok as boolean | null,
        live_access_mode: data.data.live_access_mode as 'ssh_root' | 'ssh_mysql' | 'none' | null,
        active_mysql_user: data.data.active_mysql_user as string | null,
        active_mysql_host: data.data.active_mysql_host as string | null,
        active_mysql_host_aliases: data.data.active_mysql_host_aliases as string[],
      };
    },
    enabled,
  });
}

export function useListCertificates(enabled: boolean, scope?: AdminScope) {
  return useQuery({
    queryKey: ['freepbx-certificates', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/list-certificates', scope);
      const { data } = await apiClient.get(url);
      return data.data as { certs: { cid: string; basename: string; description: string; type: string; typeLabel: string; isDefault: boolean; issuer: string; validFrom: string; validTo: string }[] };
    },
    enabled,
  });
}

export function useListPbxPorts(enabled: boolean, scope?: AdminScope) {
  return useQuery({
    queryKey: ['freepbx-pbx-ports', scope?.userId || null, scope?.accountId || null],
    queryFn: async () => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/list-pbx-ports', scope);
      const { data } = await apiClient.get(url);
      return data.data as { http_port: number | null; https_port: number | null };
    },
    enabled,
  });
}

export function useGenerateCertificate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: { name?: string; userId?: string | null; accountId?: string | null }) => {
      const { userId, accountId, ...body } = params;
      const url = toScopedUrl('/api/v1/integrations/freepbx/generate-certificate', { userId, accountId });
      const { data } = await apiClient.post(url, body);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['freepbx-certificates'] });
    },
  });
}

export function useDeleteCertificate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: { cid: string; userId?: string | null; accountId?: string | null }) => {
      const url = toScopedUrl('/api/v1/integrations/freepbx/delete-certificate', { userId: params.userId, accountId: params.accountId });
      const { data } = await apiClient.delete(url, { data: { cid: params.cid } });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['freepbx-certificates'] });
    },
  });
}

export function useSetDefaultCertificate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: { cid: string; userId?: string | null; accountId?: string | null }) => {
      const { userId, accountId, ...body } = params;
      const url = toScopedUrl('/api/v1/integrations/freepbx/set-default-certificate', { userId, accountId });
      const { data } = await apiClient.post(url, body);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['freepbx-certificates'] });
    },
  });
}

// OpenAI test connection
export function useOpenAITestConnection() {
  return useMutation({
    mutationFn: async (settings: { apiKey?: string; whisperModel: string; gptModel: string }) => {
      const { data } = await apiClient.post('/api/v1/integrations/openai/test', {
        apiKey: settings.apiKey,
        whisperModel: settings.whisperModel,
        gptModel: settings.gptModel,
      });
      return data.data;
    },
  });
}
