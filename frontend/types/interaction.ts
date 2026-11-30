export type InteractionStatus = 'pending' | 'processing' | 'completed' | 'failed';
export type InteractionSource = 'twilio' | 'freepbx' | 'freepbx-cdr';

export interface TwilioSettings {
  forwardingEnabled: boolean;
  forwardPhoneNumber: string;
  recordingEnabled: boolean;
  callTimeout: number;
  customGreeting: string;
  playRecordingBeep: boolean;
  maxRecordingLength: number;
  finishOnKey: string;
  afterHoursMessage: string;
  recordingMode: 'record-from-answer' | 'record-from-ringing' | 'do-not-record';
}

export interface FreePbxSettings {
  enabled?: boolean;
  calls_sync_enabled?: boolean;
  integration_date?: string;
  mysql_host?: string;
  mysql_port?: number;
  mysql_username?: string;
  mysql_database?: string;
  hasMysqlPassword?: boolean;
  call_history_include_inbound?: boolean;
  call_history_include_outbound?: boolean;
  call_history_include_internal?: boolean;
  ssh_host?: string;
  ssh_port?: number;
  ssh_username?: string;
  ssh_base_path?: string;
  hasSshPassword?: boolean;
  hasSshPrivateKey?: boolean;
  retention_enabled?: boolean;
  retention_days?: number;
  retention_run_time?: string;
  retention_next_run_at?: string | null;
  retention_last_run_at?: string | null;
  retention_last_result?: any;
  voicemail_enabled?: boolean;
  voicemail_base_path?: string;
  voicemail_context?: string;
  voicemail_folders?: string[];
  voicemail_sync_interval_minutes?: number;
  voicemail_last_sync_at?: string | null;
  voicemail_next_sync_at?: string | null;
  voicemail_last_result?: any;
  voicemail_transcription_enabled?: boolean;
  voicemail_email_enabled?: boolean;
  voicemail_email_enabled_at?: string | null;
  voicemail_email_extra_user_id?: string | null;
  voicemail_auto_delete_enabled?: boolean;
  voicemail_auto_delete_run_time?: string;
  voicemail_auto_delete_types?: Record<string, { enabled: boolean; days: number }>;
  voicemail_auto_delete_next_run_at?: string | null;
  voicemail_auto_delete_last_run_at?: string | null;
  voicemail_auto_delete_last_result?: any;
  graphql_client_id?: string;
  hasGraphqlClientSecret?: boolean;
  graphql_tls?: boolean;
  graphql_host?: string;
  graphql_port?: string;
  // --- Webphone (WebRTC softphone), per-account ---
  webphone_enabled?: boolean;
  webphone_extension?: string;
  webphone_sip_domain?: string;
  webphone_ws_host?: string;
  webphone_ws_port?: number;
  webphone_ws_tls?: boolean;
  webphone_rtp_start?: number;
  webphone_rtp_end?: number;
  webphone_stun_override?: string;
  hasWebphoneSipSecret?: boolean;
  webphone_provisioned_at?: string | null;
  webphone_status?: string | null;
  // --- Desk-extension pairing ---
  webphone_pair_enabled?: boolean;
  webphone_paired_extension?: string | null;
  webphone_paired_at?: string | null;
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

export interface OpenAISettings {
  enabled: boolean;
  whisperModel: string;
  gptModel: string;
  hasApiKey?: boolean;
  analysisPrompt?: string;
}

export interface Interaction {
  id: string;
  userId: string;
  callSid?: string;
  recordingSid?: string;
  callerNumber: string;
  callerName?: string;
  transcript?: string;
  analysis?: string;
  recordingUrl?: string;
  recordingPath?: string;
  recordingDeletedAt?: string | null;
  recordingDeletedReason?: string | null;
  status: InteractionStatus;
  duration?: number;
  source?: InteractionSource;
  externalId?: string;
  externalCreatedAt?: string | null;
  sourceMetadata?: Record<string, unknown> | null;
  direction?: 'inbound' | 'outbound' | 'internal' | null;
  redactionStatus?: string | null;
  redacted?: boolean;
  redactedSegments?: any;
  redactedAt?: string | null;
  syncedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  processedAt?: string;
}

export interface InteractionStats {
  totalCalls: number;
  completedCalls: number;
  failedCalls: number;
  positiveSentiment: number;
  negativeSentiment: number;
  neutralSentiment: number;
  urgentTopics: number;
  recentCalls: Interaction[];
}
