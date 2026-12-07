import { EmailIntegrationService } from '../services/email-integration.service.js';
import { logger } from '../../utils/logger.ts';
import { requirePermission } from '../../utils/require-permission.ts';

export class EmailIntegrationController {
  static async getStatus(req, res, next) {
    try {
      await requirePermission(req, 'email_integration.view');

      const status = await EmailIntegrationService.getStatus();
      res.json({
        success: true,
        data: status,
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to fetch email integration status');
      next(error);
    }
  }

  static async connect(req, res, next) {
    try {
      await requirePermission(req, 'email_integration.edit');

      const { emailAddress, refreshToken, scopes } = req.body || {};
      const integration = await EmailIntegrationService.saveConnection({
        emailAddress,
        refreshToken,
        scopes,
        connectedByUserId: req.user.id,
      });

      res.json({
        success: true,
        data: {
          connected: true,
          emailAddress: integration.emailAddress,
          scopes: integration.scopes ? integration.scopes.split(/\s+/).filter(Boolean) : [],
        },
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to save email integration');
      next(error);
    }
  }

  static async sendTestEmail(req, res, next) {
    try {
      await requirePermission(req, 'email_integration.edit');

      const { to } = req.body || {};
      const result = await EmailIntegrationService.sendEmail({
        to,
        subject: 'WiseCall Email Integration Test',
        htmlBody: `
          <p>This is a test email from WiseCall.</p>
          <p>Your Google Workspace mailbox is connected and ready to send platform emails.</p>
        `,
      });

      res.json({
        success: true,
        data: {
          id: result.id || null,
          threadId: result.threadId || null,
        },
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to send email integration test message');
      next(error);
    }
  }

  static async disconnect(req, res, next) {
    try {
      await requirePermission(req, 'email_integration.edit');

      const removed = await EmailIntegrationService.disconnect();
      res.json({
        success: true,
        data: {
          disconnected: removed,
        },
      });
    } catch (error) {
      logger.error({ error: error.message, userId: req.user?.id }, 'Failed to disconnect email integration');
      next(error);
    }
  }
}
