import { validationResult } from 'express-validator';
import { PublicAuthService } from '../services/public-auth.service.js';
import { login as authLogin, consumePasswordResetToken } from '../services/auth.service.js';
import { BadRequestError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';

function ensureValid(req) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    throw new BadRequestError(result.array().map((entry) => entry.msg).join(', '));
  }
}

export class PublicAuthController {
  // Self-hosted login (replaces Supabase signInWithPassword). Returns a signed session JWT
  // that the frontend stores as session.accessToken and the backend verifies on every call.
  static async login(req, res, next) {
    try {
      ensureValid(req);
      const { email, password } = req.body || {};
      const { user, token } = await authLogin(email, password);
      res.json({ success: true, data: { user, token } });
    } catch (error) {
      logger.warn({ error: error.message, email: req.body?.email || null }, 'Login failed');
      next(error);
    }
  }

  // Consume a password-reset token and set the new password.
  static async resetPassword(req, res, next) {
    try {
      ensureValid(req);
      const { token, password } = req.body || {};
      await consumePasswordResetToken(token, password);
      res.json({ success: true, message: 'Password updated' });
    } catch (error) {
      logger.warn({ error: error.message }, 'Password reset failed');
      next(error);
    }
  }

  static async signup(req, res, next) {
    try {
      ensureValid(req);
      const result = await PublicAuthService.register(req.body || {});
      res.status(201).json({
        success: true,
        data: result,
        message: 'Confirmation email sent',
      });
    } catch (error) {
      logger.error({ error: error.message, email: req.body?.email || null }, 'Public signup failed');
      next(error);
    }
  }

  static async forgotPassword(req, res, next) {
    try {
      ensureValid(req);
      const result = await PublicAuthService.sendPasswordReset(req.body || {});
      res.json({
        success: true,
        data: result,
        message: 'If an account exists, a password reset email will be sent',
      });
    } catch (error) {
      logger.error({ error: error.message, email: req.body?.email || null }, 'Password reset request failed');
      next(error);
    }
  }

  static async acceptInvitation(req, res, next) {
    try {
      ensureValid(req);
      const result = await PublicAuthService.markInvitationAccepted(req.body?.email || '');
      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      logger.error({ error: error.message, email: req.body?.email || null }, 'Invitation acceptance sync failed');
      next(error);
    }
  }
}
