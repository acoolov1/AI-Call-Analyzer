import { logger } from '../../../utils/logger.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { requirePermission } from '../../../utils/require-permission.js';
import { AppError, BadRequestError } from '../../../utils/errors.js';
import { runVoicemailAutoDeleteForAccountNow } from '../jobs/freepbx-voicemail-retention.job.js';

export class FreepbxVoicemailRetentionController {
  /**
   * POST /api/v1/integrations/freepbx/voicemail/auto-delete/run-now
   * Runs the voicemail auto-delete pass immediately for the current (or admin-selected)
   * account, using the exact same code path as the scheduled tick.
   */
  static async runNow(req, res, next) {
    try {
      await requirePermission(req, 'freepbx_integration.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account selected');
      }

      const result = await runVoicemailAutoDeleteForAccountNow(accountId);
      res.json({ ok: true, data: result });
    } catch (err) {
      if (err?.code === 'VM_AUTODELETE_DISABLED' || err?.code === 'SSH_MISSING') {
        return next(new BadRequestError(err.message));
      }
      if (err?.code === 'VM_AUTODELETE_BUSY') {
        return next(new AppError(err.message, 409));
      }
      if (err?.code === 'OWNER_NOT_FOUND') {
        return next(new BadRequestError(err.message));
      }
      logger.error({ error: err?.message, stack: err?.stack }, 'Manual voicemail auto-delete run failed');
      next(err);
    }
  }
}
