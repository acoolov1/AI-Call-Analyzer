import { ForbiddenError } from '../../utils/errors.ts';
import { HomeSummaryService } from '../services/home-summary.service.js';
import { isPlatformRole } from '../../utils/roles.ts';

function ensureHomeAccess(req) {
  const role = req.user?.role;
  if (isPlatformRole(role) || role === 'account_owner' || role === 'account_admin' || role === 'user') {
    return;
  }
  throw new ForbiddenError('Home summary is not available for this user.');
}

export class HomeController {
  static async summary(req, res, next) {
    try {
      ensureHomeAccess(req);
      const summary = await HomeSummaryService.getSummary(req);
      res.json({
        success: true,
        data: summary,
      });
    } catch (error) {
      next(error);
    }
  }
}
