import { Interaction } from '../models/Interaction.js';
import { NotFoundError, BadRequestError, ForbiddenError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { resolveTargetAccountId } from '../../utils/account-scope.js';

export class InteractionsController {
  /**
   * GET /api/v1/calls
   * List calls for authenticated user
   * Supports ?userId=xxx or ?accountId=xxx for super admins
   */
  static async listCalls(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      const { limit = 50, offset = 0, status, startDate, endDate } = req.query;

      const parseDate = (value, fieldName) => {
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestError(`Invalid ${fieldName} parameter`);
        }
        return parsed;
      };

      const range = {
        startDate: startDate ? parseDate(startDate, 'startDate') : undefined,
        endDate: endDate ? parseDate(endDate, 'endDate') : undefined,
      };

      if (range.startDate && range.endDate && range.startDate > range.endDate) {
        throw new BadRequestError('startDate must be before endDate');
      }

      console.log(`\n📞 Fetching calls for account: ${accountId || req.user.id}`);

      const calls = accountId ? await Interaction.findByAccountId(accountId, {
        limit: parseInt(limit, 10),
        offset: parseInt(offset, 10),
        status,
        startDate: range.startDate ? range.startDate.toISOString() : undefined,
        endDate: range.endDate ? range.endDate.toISOString() : undefined,
      }) : await Interaction.findByUserId(req.user.id, {
        limit: parseInt(limit, 10),
        offset: parseInt(offset, 10),
        status,
        startDate: range.startDate ? range.startDate.toISOString() : undefined,
        endDate: range.endDate ? range.endDate.toISOString() : undefined,
      });

      // Defense-in-depth: ensure any displayed transcript/analysis is redacted even if older
      // records were stored before redaction logic existed or if a pipeline skipped it.
      const { PciRedactionService } = await import('../services/pci-redaction.service.js');
      const redactedCalls = calls.map((c) => ({
        ...c,
        transcript: PciRedactionService.sanitizeTranscriptText(c.transcript || ''),
        analysis: PciRedactionService.sanitizeTranscriptText(c.analysis || ''),
      }));

      console.log(`✅ Found ${calls.length} calls for account ${accountId || req.user.id}`);

      // If no calls found for this user, also check default user (for migration period)
      if (!accountId && calls.length === 0) {
        const defaultUserId = process.env.DEFAULT_USER_ID || '00000000-0000-0000-0000-000000000000';
        console.log(`⚠️  No calls for user ${userId}, checking default user ${defaultUserId}`);
        const defaultUserCalls = await Interaction.findByUserId(defaultUserId, {
          limit: parseInt(limit, 10),
          offset: parseInt(offset, 10),
          status,
        });
        
        if (defaultUserCalls.length > 0) {
          console.log(`📋 Found ${defaultUserCalls.length} calls for default user - these need to be associated with your account`);
          console.log(`💡 Run: npm run associate-calls your-email@example.com`);
        }
      }

      res.json({
        success: true,
        data: redactedCalls,
        pagination: {
          limit: parseInt(limit, 10),
          offset: parseInt(offset, 10),
          count: calls.length,
        },
      });
    } catch (error) {
      console.error('❌ Error listing calls:', error.message);
      next(error);
    }
  }

  /**
   * GET /api/v1/calls/:id
   * Get call details
   */
  static async getCall(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      const { id } = req.params;

      const call = await Interaction.findById(id);
      if (accountId && call.accountId !== accountId) {
        throw new ForbiddenError('You do not have permission to view this call');
      }
      if (!accountId && call.userId !== req.user.id) {
        throw new ForbiddenError('You do not have permission to view this call');
      }
      const { PciRedactionService } = await import('../services/pci-redaction.service.js');
      const redactedCall = {
        ...call,
        transcript: PciRedactionService.sanitizeTranscriptText(call.transcript || ''),
        analysis: PciRedactionService.sanitizeTranscriptText(call.analysis || ''),
      };

      res.json({
        success: true,
        data: redactedCall,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/calls/:id
   * Delete a call
   */
  static async deleteCall(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      const { id } = req.params;

      const call = await Interaction.findById(id);
      if (accountId && call.accountId !== accountId) {
        throw new ForbiddenError('You do not have permission to delete this call');
      }
      if (!accountId && call.userId !== req.user.id) {
        throw new ForbiddenError('You do not have permission to delete this call');
      }

      await Interaction.delete(id);

      res.json({
        success: true,
        message: 'Call deleted successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/calls/:id/retry
   * Retry failed call processing
   */
  static async retryCall(req, res, next) {
    try {
      const accountId = await resolveTargetAccountId(req);
      const { id } = req.params;

      const call = await Interaction.findById(id);
      if (accountId && call.accountId !== accountId) {
        throw new ForbiddenError('You do not have permission to retry this call');
      }
      if (!accountId && call.userId !== req.user.id) {
        throw new ForbiddenError('You do not have permission to retry this call');
      }

      if (!call.recordingUrl) {
        throw new NotFoundError('Recording URL not found for this call');
      }

      // Import here to avoid circular dependency
      const { CallProcessingService } = await import('../services/call-processing.service.js');
      
      // Queue processing job (will be implemented with background jobs)
      // For now, process synchronously
      await CallProcessingService.processRecording(call.id, {
        source: call.source,
        recordingUrl: call.recordingUrl,
        recordingPath: call.recordingPath,
        call,
      });

      const updatedCall = await Interaction.findById(id);

      res.json({
        success: true,
        data: updatedCall,
        message: 'Call processing retried successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/calls/:id
   * Delete a single call
   */
  static async deleteCall(req, res, next) {
    try {
      const { id } = req.params;
      const targetAccountId = await resolveTargetAccountId(req);

      logger.info({ callId: id, targetAccountId, adminId: req.user.id }, 'Deleting call');

      // Verify ownership
      const call = await Interaction.findById(id);
      if (!call) {
        throw new NotFoundError('Call not found');
      }

      if (targetAccountId ? call.accountId !== targetAccountId : call.userId !== req.user.id) {
        throw new BadRequestError('You do not have permission to delete this call');
      }

      // Delete the call
      await Interaction.delete(id);

      logger.info({ callId: id }, 'Call deleted successfully');

      res.json({
        success: true,
        message: 'Call deleted successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/calls/bulk
   * Delete multiple calls
   */
  static async bulkDeleteCalls(req, res, next) {
    try {
      const { callIds } = req.body;
      const targetAccountId = await resolveTargetAccountId(req);

      if (!Array.isArray(callIds) || callIds.length === 0) {
        throw new BadRequestError('callIds must be a non-empty array');
      }

      logger.info({ count: callIds.length, targetAccountId, adminId: req.user.id }, 'Bulk deleting calls');

      // Verify ownership of all calls
      const calls = await Promise.all(
        callIds.map(id => Interaction.findById(id))
      );

      const unauthorizedCalls = calls.filter(
        (call) => call && (targetAccountId ? call.accountId !== targetAccountId : call.userId !== req.user.id)
      );
      if (unauthorizedCalls.length > 0) {
        throw new BadRequestError('You do not have permission to delete some of these calls');
      }

      const notFoundCalls = calls.filter(call => !call);
      if (notFoundCalls.length > 0) {
        logger.warn({ count: notFoundCalls.length }, 'Some calls not found');
      }

      // Delete all valid calls
      const validCallIds = calls.filter(call => call).map(call => call.id);
      await Interaction.bulkDelete(validCallIds);

      logger.info({ deleted: validCallIds.length }, 'Bulk delete completed');

      res.json({
        success: true,
        message: `${validCallIds.length} call(s) deleted successfully`,
        deleted: validCallIds.length,
      });
    } catch (error) {
      next(error);
    }
  }
}

