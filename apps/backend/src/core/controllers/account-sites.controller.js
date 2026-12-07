import { Site } from '../models/Site.js';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { resolveTargetAccountId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';

async function requireScopedSite(accountId, siteId) {
  const site = await Site.findById(siteId);
  if (site.accountId !== accountId) {
    throw new ForbiddenError('You do not have access to that site');
  }
  return site;
}

export class AccountSitesController {
  static async listSites(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.sites.view');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const sites = await Site.listByAccountId(accountId);
      res.json({
        success: true,
        data: sites,
      });
    } catch (error) {
      next(error);
    }
  }

  static async createSite(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.sites.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      const site = await Site.create({
        ...(req.body || {}),
        accountId,
      });
      res.status(201).json({
        success: true,
        data: site,
        message: 'Site created successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateSite(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.sites.edit');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      await requireScopedSite(accountId, req.params.siteId);
      const site = await Site.update(req.params.siteId, req.body || {});
      res.json({
        success: true,
        data: site,
        message: 'Site updated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async deleteSite(req, res, next) {
    try {
      await requirePermission(req, 'account_settings.sites.delete');
      const accountId = await resolveTargetAccountId(req);
      if (!accountId) {
        throw new BadRequestError('No account context available');
      }

      await requireScopedSite(accountId, req.params.siteId);
      await Site.delete(req.params.siteId);
      res.json({
        success: true,
        message: 'Site deleted successfully',
      });
    } catch (error) {
      next(error);
    }
  }
}
