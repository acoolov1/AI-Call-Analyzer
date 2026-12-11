import express from 'express';
import bodyParser from 'body-parser';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config/env.ts';
import { getPool, closePool } from './config/database.ts';
import { logger } from './utils/logger.ts';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { metricsMiddleware, getMetrics } from './middleware/metrics.middleware.js';
import routes from './routes/index.js';
import { YealinkProvisionController } from './core/controllers/yealink-provision.controller.js';
import { scheduleSystemMetricsHistorySampling, stopSystemMetricsHistorySampling } from './jobs/system-metrics-history.job.js';
import { attachWebphoneProxy } from './core/services/webphone-signaling.service.js';
import { syncPermissionCatalog } from './core/services/permission-catalog.service.js';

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
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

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

syncPermissionCatalog().catch((error) => {
  logger.error({ err: error }, 'Permission catalog sync failed');
});

// Local-only system metrics sampling for server monitoring.
scheduleSystemMetricsHistorySampling();

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  stopSystemMetricsHistorySampling();
  await closePool();
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down gracefully');
  stopSystemMetricsHistorySampling();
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

