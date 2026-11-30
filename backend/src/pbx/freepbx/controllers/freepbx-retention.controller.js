import { logger } from '../../../utils/logger.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { requirePermission } from '../../../utils/require-permission.js';
import { AppError, BadRequestError } from '../../../utils/errors.js';
import { runRetentionForAccountNow } from '../jobs/freepbx-retention.job.js';

export class FreepbxRetentionController {
  /**
   * POST /api/v1/integrations/freepbx/retention/run-now
   * Runs the retention pass immediately for the current (or admin-selected)
   * account. Uses the exact same code path as the scheduled tick.
   */
  static async runNow(req, res, next) {
    try {
      await requirePermission(req, 'freepbx_integration.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account selected');
      }

      const result = await runRetentionForAccountNow(accountId);
      res.json({ ok: true, data: result });
    } catch (err) {
      if (err?.code === 'RETENTION_DISABLED' || err?.code === 'SSH_MISSING') {
        return next(new BadRequestError(err.message));
      }
      if (err?.code === 'RETENTION_BUSY') {
        return next(new AppError(err.message, 409));
      }
      if (err?.code === 'OWNER_NOT_FOUND') {
        return next(new BadRequestError(err.message));
      }
      logger.error({ error: err?.message, stack: err?.stack }, 'Manual FreePBX retention run failed');
      next(err);
    }
  }
}
