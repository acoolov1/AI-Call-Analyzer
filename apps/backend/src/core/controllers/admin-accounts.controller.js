import { validationResult } from 'express-validator';
import { Account } from '../models/Account.js';
import { AccountProvisioningService } from '../services/account-provisioning.service.js';
import { AccountLifecycleService } from '../services/account-lifecycle.service.js';
import { BadRequestError } from '../../utils/errors.ts';
import { logger } from '../../utils/logger.ts';

/** Attach each account's Asterisk tenant (code, status, server); null when the PBX DB is unavailable. */
async function withTenantSummaries(accounts) {
  try {
    const { AsteriskTenant } = await import('../../pbx/asterisk/tenant/tenant.model.js');
    const summaries = await AsteriskTenant.listSummariesByAccountIds(accounts.map((account) => account.id));
    const byAccount = new Map(summaries.map((summary) => [summary.accountId, summary]));
    return accounts.map((account) => {
      const summary = byAccount.get(account.id);
      return {
        ...account,
        tenant: summary
          ? { tenantCode: summary.tenantCode, status: summary.status, serverName: summary.serverName }
          : null,
      };
    });
  } catch (error) {
    logger.warn({ error: error.message }, 'Could not load tenant summaries for accounts list');
    return accounts.map((account) => ({ ...account, tenant: null }));
  }
}

function ensureValid(req) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    throw new BadRequestError(result.array().map((entry) => entry.msg).join(', '));
  }
}

export class AdminAccountsController {
  static async listAccounts(req, res, next) {
    try {
      const accounts = await withTenantSummaries(await Account.listWithSummary(req.query.search || ''));
      res.json({
        success: true,
        data: accounts,
      });
    } catch (error) {
      next(error);
    }
  }

  static async createAccount(req, res, next) {
    try {
      ensureValid(req);
      const { accountId } = await AccountProvisioningService.createManualAccount(req.body || {});

      // New accounts provision their tenant immediately. provisionTenant first does a quick
      // SSH liveness probe of the target box, so an offline server fails fast. If provisioning
      // fails, keep the account and surface a warning — the Integration page shows the account
      // has no tenant yet.
      let warning;
      try {
        const { provisionTenant } = await import(
          '../../pbx/asterisk/tenant/tenant-provisioning.service.js'
        );
        await provisionTenant({
          accountId,
          preferredServerId: req.body?.serverId || null,
        });
      } catch (provisionError) {
        warning = `Account created, but provisioning its tenant failed: ${provisionError.message}.`;
      }

      const account = await Account.findAdminById(accountId);
      res.status(201).json({
        success: true,
        data: account,
        message: 'Account created successfully',
        ...(warning ? { warning } : {}),
      });
    } catch (error) {
      next(error);
    }
  }

  static async getAccount(req, res, next) {
    try {
      ensureValid(req);
      const account = await Account.findAdminById(req.params.accountId);
      res.json({
        success: true,
        data: account,
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateAccount(req, res, next) {
    try {
      ensureValid(req);
      const updated = await Account.update(req.params.accountId, req.body || {});
      const account = await Account.findAdminById(updated.id);
      res.json({
        success: true,
        data: account,
        message: 'Account updated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async deactivateAccount(req, res, next) {
    try {
      ensureValid(req);
      const account = await AccountLifecycleService.setAccountStatus(req.params.accountId, 'inactive');
      res.json({
        success: true,
        data: account,
        message: 'Account deactivated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async reactivateAccount(req, res, next) {
    try {
      ensureValid(req);
      const account = await AccountLifecycleService.setAccountStatus(req.params.accountId, 'active');
      res.json({
        success: true,
        data: account,
        message: 'Account reactivated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async deleteAccount(req, res, next) {
    try {
      ensureValid(req);
      const result = await AccountLifecycleService.deleteAccount(req.params.accountId, {
        deletedByUserId: req.user?.id || null,
      });
      res.json({
        success: true,
        data: result,
        message: result.authWarnings.length
          ? 'Account deleted. Some auth users could not be removed automatically.'
          : 'Account deleted successfully',
      });
    } catch (error) {
      next(error);
    }
  }
}
