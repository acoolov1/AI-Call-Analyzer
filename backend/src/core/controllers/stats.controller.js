import { Interaction } from '../models/Interaction.js';
import { logger } from '../../utils/logger.js';
import { resolveTargetAccountId } from '../../utils/account-scope.js';

export class StatsController {
  /**
   * GET /api/v1/stats
   * Get dashboard statistics
   * Supports ?userId=xxx or ?accountId=xxx for super admins
   */
  static async getStats(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        logger.warn({ userId: req.user?.id }, 'Stats request has no account context');
      }

      const stats = accountId
        ? await Interaction.getStatsByAccountId(accountId)
        : await Interaction.getStats(req.user.id);

      res.json({
        success: true,
        data: stats,
      });
    } catch (error) {
      next(error);
    }
  }
}

