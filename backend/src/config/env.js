import dotenv from 'dotenv';

dotenv.config();

const requiredEnvVars = [
  'DATABASE_URL',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'OPENAI_API_KEY',
];

const optionalEnvVars = {
  PORT: 3000,
  NODE_ENV: 'development',
  REDIS_URL: 'redis://localhost:6379',
  FRONTEND_URL: 'http://localhost:3001',
  GOOGLE_OAUTH_REDIRECT_URI: '',
  FREEPBX_CRED_SECRET: null,
  INTEGRATIONS_ENCRYPTION_KEY: '',
  // Asterisk integration (separate, self-hosted datastore + fleet defaults).
  ASTERISK_DATABASE_URL: '',
  ASTERISK_DEFAULT_BASE_DOMAIN: 'pbx.wisecall.co',
  ASTERISK_DEFAULT_VERSION: '22',
  WISECALL_PUBLIC_IP: '',
  FREEPBX_ENABLED: 'false',
  FREEPBX_PORT: '8089',
  FREEPBX_TLS: 'true',
  FREEPBX_TLS_REJECT_UNAUTHORIZED: 'false',
  FREEPBX_SYNC_INTERVAL_MINUTES: '5',
  // Webphone (WebRTC softphone) — central signaling proxy + default media config.
  WEBPHONE_WS_PATH: '/webphone-ws',
  WEBPHONE_SIGNALING_WSS_URL: '',
  WEBPHONE_STUN_URLS: 'stun:stun.l.google.com:19302',
  WEBPHONE_TURN_URL: '',
  WEBPHONE_TURN_USERNAME: '',
  WEBPHONE_TURN_PASSWORD: '',
  WEBPHONE_RTP_START: '10000',
  WEBPHONE_RTP_END: '20000',
  WEBPHONE_PROXY_PUBLIC_IP: '',
};

// Validate required environment variables
function validateEnv() {
  const missing = requiredEnvVars.filter(key => !process.env[key]);
  
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}\n` +
      'Please check your .env file.'
    );
  }
}

// Set defaults for optional variables
function setDefaults() {
  Object.entries(optionalEnvVars).forEach(([key, defaultValue]) => {
    if (!process.env[key]) {
      process.env[key] = String(defaultValue);
    }
  });
}

// Initialize
setDefaults();

if (process.env.NODE_ENV !== 'test') {
  validateEnv();
}

export const config = {
  port: parseInt(process.env.PORT, 10),
  nodeEnv: process.env.NODE_ENV,
  database: {
    url: process.env.DATABASE_URL,
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  },
  // Asterisk project data lives in its OWN local Postgres (fully separate from the
  // Supabase-backed core/FreePBX database). The Asterisk module imports only this pool.
  asteriskDatabase: {
    url: process.env.ASTERISK_DATABASE_URL || '',
  },
  asterisk: {
    defaultBaseDomain: process.env.ASTERISK_DEFAULT_BASE_DOMAIN || 'pbx.wisecall.co',
    defaultVersion: process.env.ASTERISK_DEFAULT_VERSION || '22',
    // Public IP of this wisecall backend, used to allowlist AMI/ARI on provisioned boxes.
    wisecallPublicIp: process.env.WISECALL_PUBLIC_IP || '',
    // Contact email used when registering Let's Encrypt certs on provisioned boxes
    // (expiry notices + ACME ToS). Not tied to validation.
    letsencryptEmail: process.env.ASTERISK_LETSENCRYPT_EMAIL || 'admin@wisecall.co',
  },
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID,
    authToken: process.env.TWILIO_AUTH_TOKEN,
    webhookSecret: process.env.TWILIO_WEBHOOK_SECRET,
    businessPhoneNumber: process.env.BUSINESS_PHONE_NUMBER,
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY,
  },
  google: {
    oauthClientId: process.env.GOOGLE_OAUTH_CLIENT_ID || '',
    oauthClientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET || '',
    redirectUri:
      process.env.GOOGLE_OAUTH_REDIRECT_URI
      || `${process.env.FRONTEND_URL || 'http://localhost:3001'}/api/integrations/google/callback`,
  },
  integrations: {
    encryptionKey: process.env.INTEGRATIONS_ENCRYPTION_KEY || '',
  },
  redis: {
    url: process.env.REDIS_URL,
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'change-me-in-production',
  },
  cors: {
    frontendUrl: process.env.FRONTEND_URL,
  },
  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  },
  freepbx: {
    enabled: process.env.FREEPBX_ENABLED === 'true',
    host: process.env.FREEPBX_HOST,
    port: parseInt(process.env.FREEPBX_PORT || '8089', 10),
    username: process.env.FREEPBX_USERNAME,
    password: process.env.FREEPBX_PASSWORD,
    credSecret: process.env.FREEPBX_CRED_SECRET,
    tls: process.env.FREEPBX_TLS !== 'false',
    rejectUnauthorized: process.env.FREEPBX_TLS_REJECT_UNAUTHORIZED !== 'false',
    syncIntervalMinutes: parseInt(process.env.FREEPBX_SYNC_INTERVAL_MINUTES || '5', 10) || 5,
    defaultUserId: process.env.FREEPBX_DEFAULT_USER_ID,
  },
  // Webphone (WebRTC softphone). Signaling flows through the central WiseCall proxy
  // (one app cert); media (DTLS-SRTP) goes directly browser -> FreePBX via ICE.
  webphone: {
    // Path on the app host that the reverse proxy forwards (with WebSocket upgrade) to
    // this backend. The browser connects to wss://<app-host><wsPath>?token=...
    wsPath: process.env.WEBPHONE_WS_PATH || '/webphone-ws',
    // Absolute wss URL handed to the dialer. When blank the frontend derives it from the
    // current origin (wss://<window.location.host><wsPath>).
    signalingWssUrl: process.env.WEBPHONE_SIGNALING_WSS_URL || '',
    stunUrls: String(process.env.WEBPHONE_STUN_URLS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    turnUrl: process.env.WEBPHONE_TURN_URL || '',
    turnUsername: process.env.WEBPHONE_TURN_USERNAME || '',
    turnPassword: process.env.WEBPHONE_TURN_PASSWORD || '',
    rtpStart: parseInt(process.env.WEBPHONE_RTP_START || '10000', 10) || 10000,
    rtpEnd: parseInt(process.env.WEBPHONE_RTP_END || '20000', 10) || 20000,
    // HMAC key used to sign/verify short-lived proxy tokens. Falls back to the JWT secret.
    proxySecret: process.env.WEBPHONE_PROXY_SECRET || process.env.JWT_SECRET || 'change-me-in-production',
    // Public IP of this WiseCall server. When set, provisioning adds it to the PBX firewall
    // 'trusted' zone so the signaling proxy can reach the PBX wss port.
    proxyPublicIp: process.env.WEBPHONE_PROXY_PUBLIC_IP || '',
  },
};

