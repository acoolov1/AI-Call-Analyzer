import { Site } from '../models/Site.js';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { resolveTargetAccountId } from '../../utils/account-scope.ts';
import { requirePermission } from '../../utils/require-permission.ts';
import { logger } from '../../utils/logger.ts';
import { AsteriskTenant } from '../../pbx/asterisk/tenant/tenant.model.js';
import { applyTenantConfig } from '../../pbx/asterisk/apply.service.js';
import { isAsteriskDbConfigured } from '../../pbx/asterisk/db.js';

async function requireScopedSite(accountId, siteId) {
  const site = await Site.findById(siteId);
  if (site.accountId !== accountId) {
    throw new ForbiddenError('You do not have access to that site');
  }
  return site;
}

/**
 * Outbound caller IDs depend on the account's sites (each extension's site Main, and the
 * primary site's Main as the account default), so re-apply the phone config when they change.
 * Returns a warning when the apply fails; the site change itself is kept.
 */
async function applySiteChange(accountId) {
  if (!isAsteriskDbConfigured()) return null;
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  if (!tenant) return null;
  try {
    await applyTenantConfig(tenant.id);
    return null;
  } catch (error) {
    logger.error({ accountId, tenantId: tenant.id, error: error.message }, 'Site change apply failed');
    return `Saved, but updating the phone system failed: ${error.message}`;
  }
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
      const warning = site.isPrimary ? await applySiteChange(accountId) : null;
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
      const warning = site.isPrimary !== before.isPrimary ? await applySiteChange(accountId) : null;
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
      const warning = await applySiteChange(accountId);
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
