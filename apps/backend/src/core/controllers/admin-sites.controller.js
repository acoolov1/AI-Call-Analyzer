import { validationResult } from 'express-validator';
import { Site } from '../models/Site.js';
import { BadRequestError } from '../../utils/errors.ts';

function ensureValid(req) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    throw new BadRequestError(result.array().map((entry) => entry.msg).join(', '));
  }
}

export class AdminSitesController {
  static async listSites(req, res, next) {
    try {
      ensureValid(req);
      const sites = await Site.listByAccountId(req.params.accountId);
      res.json({
        success: true,
        data: sites,
      });
    } catch (error) {
      next(error);
    }
  }
}
