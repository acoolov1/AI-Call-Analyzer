import pLimit from 'p-limit';
import { query } from '../../../config/database.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { FreepbxMonitorService } from '../services/freepbx-monitor.service.js';
import { upsertSnapshot } from '../../../utils/health-snapshot.js';
import { logger } from '../../../utils/logger.js';

const INTERVAL_MS = 5 * 60 * 1000;
const CONCURRENCY = 15;
const PER_ACCOUNT_TIMEOUT_MS = 30_000;

let schedulerHandle = null;
let inFlight = false;

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Health check timed out')), ms)),
  ]);
}

async function getAccountsWithSsh() {
  const result = await query(
    `SELECT id, name, freepbx_settings->>'ssh_host' AS ssh_host
     FROM accounts
     WHERE freepbx_settings IS NOT NULL
       AND freepbx_settings->>'ssh_host' IS NOT NULL
       AND freepbx_settings->>'ssh_host' != ''
       AND (freepbx_settings->>'enabled')::boolean IS TRUE
     ORDER BY name`
  );
  return result.rows || [];
}

async function checkAccount(accountId, sshHost) {
  const settings = await AccountSettings.getFreepbxSettings(accountId);
  if (!settings?.ssh_host || !settings?.ssh_username) {
    throw new Error('Missing SSH credentials');
  }

  const [systemInfo, firewallInfo] = await Promise.all([
    FreepbxMonitorService.getSystemInfo(settings),
    FreepbxMonitorService.getFirewallInfo(settings),
  ]);

  return {
    ssh_host: sshHost,
    ...systemInfo,
    ...firewallInfo,
  };
}

export async function runFreePbxHealthCheck({ reason = 'scheduled' } = {}) {
  if (inFlight) {
    logger.info('FreePBX health check already in progress, skipping');
    return { checked: 0, skipped: true };
  }

  inFlight = true;
  const startTime = Date.now();
  let successCount = 0;
  let errorCount = 0;

  try {
    const accounts = await getAccountsWithSsh();
    if (!accounts.length) {
      logger.info('No accounts with SSH credentials, skipping health check');
      return { checked: 0, reason };
    }

    logger.info({ reason, accountCount: accounts.length }, 'Starting FreePBX health check');
    const limit = pLimit(CONCURRENCY);

    await Promise.all(
      accounts.map((acct) =>
        limit(async () => {
          try {
            const data = await withTimeout(checkAccount(acct.id, acct.ssh_host), PER_ACCOUNT_TIMEOUT_MS);
            await upsertSnapshot(acct.id, data, 'ok', null);
            successCount++;
          } catch (err) {
            await upsertSnapshot(acct.id, null, 'error', err.message).catch(() => {});
            errorCount++;
            logger.warn({ accountId: acct.id, accountName: acct.name, error: err.message }, 'Health check failed for account');
          }
        })
      )
    );

    const duration = Date.now() - startTime;
    logger.info({ success: successCount, errors: errorCount, total: accounts.length, duration, reason }, 'FreePBX health check completed');
    return { checked: successCount, errors: errorCount, total: accounts.length, duration, reason };
  } catch (err) {
    logger.error({ error: err.message, stack: err.stack }, 'FreePBX health check failed');
    throw err;
  } finally {
    inFlight = false;
  }
}

export function scheduleFreePbxHealthCheck() {
  if (schedulerHandle) {
    logger.warn('FreePBX health check already scheduled');
    return;
  }

  runFreePbxHealthCheck({ reason: 'startup' }).catch((err) => {
    logger.error({ error: err.message }, 'Initial FreePBX health check failed');
  });

  schedulerHandle = setInterval(() => {
    runFreePbxHealthCheck({ reason: 'scheduled' }).catch((err) => {
      logger.error({ error: err.message }, 'Scheduled FreePBX health check failed');
    });
  }, INTERVAL_MS);

  logger.info({ intervalMinutes: INTERVAL_MS / 60_000 }, 'Scheduled FreePBX health check job');
}

export function stopFreePbxHealthCheck() {
  if (schedulerHandle) {
    clearInterval(schedulerHandle);
    schedulerHandle = null;
    logger.info('Stopped FreePBX health check job');
  }
}
