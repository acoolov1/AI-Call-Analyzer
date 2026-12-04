import express from 'express';
import bodyParser from 'body-parser';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config/env.js';
import { getPool, closePool } from './config/database.js';
import { logger } from './utils/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { metricsMiddleware, getMetrics } from './middleware/metrics.middleware.js';
import routes from './routes/index.js';
import { YealinkProvisionController } from './core/controllers/yealink-provision.controller.js';
import { initializeWorkers, closeQueues } from './jobs/queue.js';
import { scheduleFreePbxSync } from './pbx/freepbx/jobs/freepbx-sync.job.js';
import { scheduleFreePbxCdrSync } from './pbx/freepbx/jobs/freepbx-cdr-sync.job.js';
import { scheduleFreePbxRetention } from './pbx/freepbx/jobs/freepbx-retention.job.js';
import { scheduleFreePbxVoicemailJobs } from './pbx/freepbx/jobs/freepbx-voicemail.job.js';
import { scheduleFreePbxVoicemailAutoDelete } from './pbx/freepbx/jobs/freepbx-voicemail-retention.job.js';
import { scheduleSystemMetricsHistorySampling, stopSystemMetricsHistorySampling } from './jobs/system-metrics-history.job.js';
import { scheduleFreePbxHealthCheck, stopFreePbxHealthCheck } from './pbx/freepbx/jobs/freepbx-health-check.job.js';
import { attachWebphoneProxy } from './core/services/webphone-signaling.service.js';

const app = express();

// Trust first proxy (e.g. nginx, Next.js) so X-Forwarded-For is accepted and rate limiter does not throw
app.set('trust proxy', 1);

// Security middleware
app.use(helmet());

// CORS configuration
app.use(cors({
  origin: config.cors.frontendUrl,
  credentials: true,
}));

// Body parsing
// Twilio sends webhooks as application/x-www-form-urlencoded
// We need to parse this before signature verification
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

// Special handling for Twilio webhooks - ensure body is parsed correctly
app.use((req, res, next) => {
  if (req.path.includes('/webhooks/twilio') || req.path === '/voice' || req.path === '/recording') {
    if (Object.keys(req.body || {}).length === 0 && req.headers['content-type']?.includes('application/x-www-form-urlencoded')) {
      logger.warn('Twilio webhook body appears empty');
    }
  }
  next();
});

// Request logging and metrics
app.use(metricsMiddleware);
app.use((req, res, next) => {
  logger.info({
    method: req.method,
    url: req.url,
    ip: req.ip,
  }, 'Incoming request');
  next();
});

// Health check endpoint
app.get('/health', async (req, res) => {
  try {
    // Check database connection
    const pool = getPool();
    await pool.query('SELECT 1');
    
    const metrics = getMetrics();
    
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      database: 'connected',
      metrics,
    });
  } catch (error) {
    logger.error({ error: error.message }, 'Health check failed');
    res.status(503).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      database: 'disconnected',
    });
  }
});

// Public Yealink provisioning endpoint (no auth - phones request their config by MAC)
app.get('/provision/:mac.cfg', YealinkProvisionController.publicProvision);

// API routes
app.use(routes);

// 404 handler
app.use(notFoundHandler);

// Error handler (must be last)
app.use(errorHandler);

// Initialize database connection
getPool();

// Initialize background job workers (async, non-blocking)
if (config.redis.url) {
  initializeWorkers().catch((error) => {
    logger.warn({ error: error.message }, 'Failed to initialize background workers, continuing without them');
  });
}

// FreePBX background schedulers can be disabled system-wide (e.g. during the
// Asterisk/FreePBX server decoupling) by setting FREEPBX_BACKGROUND_JOBS=off.
// This gates every FreePBX job that reaches out to client PBX boxes or spends
// OpenAI: sync, CDR/AI analysis, recording retention, voicemail (incl. emails),
// voicemail auto-delete, and the health check. Local-only system metrics
// sampling always runs so server monitoring is unaffected.
if (process.env.FREEPBX_BACKGROUND_JOBS === 'off') {
  logger.warn('FREEPBX_BACKGROUND_JOBS=off — FreePBX schedulers (sync, CDR/AI, retention, voicemail, voicemail auto-delete, health check) are DISABLED');
} else {
  scheduleFreePbxSync();
  scheduleFreePbxCdrSync();
  scheduleFreePbxRetention();
  scheduleFreePbxVoicemailJobs();
  scheduleFreePbxVoicemailAutoDelete();
  scheduleFreePbxHealthCheck();
}

scheduleSystemMetricsHistorySampling();

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  stopSystemMetricsHistorySampling();
  stopFreePbxHealthCheck();
  await closeQueues();
  await closePool();
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down gracefully');
  stopSystemMetricsHistorySampling();
  stopFreePbxHealthCheck();
  await closeQueues();
  await closePool();
  process.exit(0);
});

// Start server
const port = config.port;

const server = app.listen(port, () => {
  logger.info({ port, nodeEnv: config.nodeEnv }, 'Server started successfully');
  console.log(`\n🚀 Server running on http://localhost:${port}`);
  console.log(`💚 Health check: http://localhost:${port}/health\n`);
});

// Webphone (WebRTC softphone) signaling proxy: browser SIP-over-wss -> PBX /ws.
attachWebphoneProxy(server);

export default app;

