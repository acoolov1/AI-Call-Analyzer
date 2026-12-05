export type InteractionStatus = 'pending' | 'processing' | 'completed' | 'failed';
export type InteractionSource = 'twilio' | 'freepbx' | 'freepbx-cdr';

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
