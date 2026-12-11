import { Site } from '../models/Site.js';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { resolveTargetAccountId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';
import { applyAccountConfig } from '../../pbx/asterisk/apply.service.js';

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
      const warning = site.isPrimary ? await applyAccountConfig(accountId) : null;
      res.status(201).json({
        success: true,
        data: site,
        message: 'Site created successfully',
        ...(warning ? { warning } : {}),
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

      const before = await requireScopedSite(accountId, req.params.siteId);
      const site = await Site.update(req.params.siteId, req.body || {});
      const warning = site.isPrimary !== before.isPrimary ? await applyAccountConfig(accountId) : null;
      res.json({
        success: true,
        data: site,
        message: 'Site updated successfully',
        ...(warning ? { warning } : {}),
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
      const warning = await applyAccountConfig(accountId);
      res.json({
        success: true,
        message: 'Site deleted successfully',
        ...(warning ? { warning } : {}),
      });
    } catch (error) {
      next(error);
    }
  }
}
