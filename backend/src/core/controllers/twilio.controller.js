import { Interaction } from '../models/Interaction.js';
import { TwilioService } from '../services/twilio.service.js';
import { CallProcessingService } from '../services/call-processing.service.js';
import { CALL_SOURCE, CALL_STATUS } from '../../utils/constants.js';
import { logger } from '../../utils/logger.js';
import { config } from '../../config/env.js';
import { query } from '../../config/database.js';
import { User } from '../models/User.js';
import { AccountSettings } from '../models/AccountSettings.js';

export class TwilioController {
  /**
   * POST /api/v1/webhooks/twilio/voice
   * Handle incoming call webhook
   */
    static async handleVoiceWebhook(req, res, next) {
    // Always log that we received the webhook
    logger.debug('\n═══════════════════════════════════════════════════════════');
    logger.debug('🔔 VOICE WEBHOOK RECEIVED');
    logger.debug('═══════════════════════════════════════════════════════════');
    logger.debug('Time:', new Date().toISOString());
    logger.debug('═══════════════════════════════════════════════════════════\n');
    
    try {
      const callerNumber = req.body.From || req.body.Caller || 'Unknown';
      let callerName = req.body.FromName || req.body.CallerName || null;
      const callSid = req.body.CallSid;

      logger.debug(`📞 Call SID: ${callSid}`);
      logger.debug(`📞 Caller: ${callerNumber}`);
      
      // Lookup caller name if not provided
      if (!callerName && callerNumber !== 'Unknown') {
        logger.debug('🔍 Looking up caller name...');
        try {
          callerName = await TwilioService.lookupCallerName(callerNumber);
          if (callerName) {
            logger.debug(`✅ Found caller name: ${callerName}`);
          } else {
            logger.debug('ℹ️  No caller name found');
          }
        } catch (error) {
          logger.debug('⚠️  Caller lookup failed:', error.message);
        }
      }
      
      logger.info({
        callSid,
        callerNumber,
        callerName,
        body: req.body,
        headers: {
          host: req.headers.host,
          'x-forwarded-host': req.headers['x-forwarded-host'],
          'x-forwarded-proto': req.headers['x-forwarded-proto'],
        },
      }, 'Incoming call webhook');

      // Get host and protocol
      let host = req.headers['host'];
      if (!host) {
        host = req.headers['x-forwarded-host'];
      }
      if (!host) {
        host = req.get('host');
      }

      const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';

      if (!host) {
        logger.error('No host header found in voice webhook');
        const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>Please configure your webhook URL with a proper host.</Say>
  <Hangup/>
</Response>`;
        res.type('text/xml');
        return res.status(200).send(twiml);
      }

      // For now, use a default user ID (will be replaced with proper user lookup)
      // TODO: Map Twilio number to user account
      const defaultUserId = process.env.DEFAULT_USER_ID || '00000000-0000-0000-0000-000000000000';

      // Log which user ID is being used
      logger.debug(`\n👤 Using DEFAULT_USER_ID: ${defaultUserId}`);
      logger.debug(`   (From env: ${process.env.DEFAULT_USER_ID || 'NOT SET - using fallback'})`);

      // Ensure default user exists and fetch their settings
      logger.debug('👤 Checking default user...');
      const userCheck = await query('SELECT id FROM users WHERE id = $1', [defaultUserId]);
      
      let userSettings = {};
      if (userCheck.rows.length === 0) {
        // Create default user if it doesn't exist
        logger.debug('⚠️  Default user not found, creating it...');
        logger.warn({ defaultUserId }, 'Default user not found, creating it');
        await query(
          `INSERT INTO users (id, email, created_at, updated_at)
           VALUES ($1, $2, NOW(), NOW())
           ON CONFLICT (id) DO NOTHING`,
          [defaultUserId, process.env.DEFAULT_USER_EMAIL || 'default@example.com']
        );
        logger.debug('✅ Default user created');
        logger.info({ defaultUserId }, 'Created default user');
      } else {
        logger.debug('✅ Default user exists');
        const defaultUserCtx = await User.getAuthContext(defaultUserId);
        if (defaultUserCtx?.accountId) {
          userSettings = (await AccountSettings.getTwilioSettings(defaultUserCtx.accountId)) || {};
        }
        logger.debug('⚙️  User Twilio settings:', JSON.stringify(userSettings, null, 2));
      }

      // Create call record
      logger.debug('💾 Creating call record...');
      const call = await Interaction.create({
        userId: defaultUserId,
        callSid,
        callerNumber,
        callerName,
        status: CALL_STATUS.PENDING,
        source: CALL_SOURCE.TWILIO,
        externalId: callSid,
        sourceMetadata: req.body,
      });

      logger.debug(`✅ Call record created: ${call.id}`);
      logger.info({ callId: call.id, callSid }, 'Call record created');

      // Generate recording complete URL
      // Use the full API path for better compatibility with signature verification
      const recordingCompleteUrl = `${protocol}://${host}/api/v1/webhooks/twilio/recording?CallSid=${encodeURIComponent(callSid)}`;
      logger.debug('\n═══════════════════════════════════════════════════════════');
      logger.debug('📞 RECORDING WEBHOOK CONFIGURATION:');
      logger.debug('═══════════════════════════════════════════════════════════');
      logger.debug('Recording Callback URL:', recordingCompleteUrl);
      logger.debug('Protocol:', protocol);
      logger.debug('Host:', host);
      logger.debug('Call SID:', callSid);
      logger.debug('═══════════════════════════════════════════════════════════\n');

      // Generate TwiML
      logger.debug('📝 Generating TwiML...');
      let twiml;
      try {
        twiml = TwilioService.generateForwardTwiML({
          callSid,
          host,
          protocol,
          recordingCompleteUrl,
          userSettings,
        });
        logger.debug('✅ TwiML generated successfully');
      } catch (error) {
        console.error('❌ Error generating TwiML:', error.message);
        logger.error({ error: error.message }, 'Error generating TwiML');
        // Return a simple TwiML that just says something and hangs up
        twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>Thank you for calling. Your call is being processed.</Say>
  <Record 
    recordingStatusCallback="${recordingCompleteUrl}"
    recordingStatusCallbackMethod="POST"
    maxLength="3600"
    finishOnKey="#"/>
  <Say>Thank you. Goodbye.</Say>
  <Hangup/>
</Response>`;
      }

      logger.debug('📤 Sending TwiML response...');
      logger.debug('\n═══════════════════════════════════════════════════════════');
      logger.debug('📝 GENERATED TWIML:');
      logger.debug('═══════════════════════════════════════════════════════════');
      logger.debug(twiml);
      logger.debug('═══════════════════════════════════════════════════════════\n');
      res.type('text/xml');
      res.status(200).send(twiml);
      logger.debug('✅ TwiML sent successfully!\n');
    } catch (error) {
      // Enhanced error logging
      logger.error({ 
        error: error.message, 
        stack: error.stack,
        callSid: req.body?.CallSid,
        callerNumber: req.body?.From,
        body: req.body,
      }, 'Error handling voice webhook');
      
      // Console log for immediate visibility (always show, even if logger is quiet)
      console.error('\n');
      console.error('═══════════════════════════════════════════════════════════');
      console.error('❌ WEBHOOK ERROR ❌');
      console.error('═══════════════════════════════════════════════════════════');
      console.error('Time:', new Date().toISOString());
      console.error('Message:', error.message);
      console.error('Stack:', error.stack);
      if (req.body) {
        console.error('Request body:', JSON.stringify(req.body, null, 2));
      }
      console.error('Headers:', JSON.stringify(req.headers, null, 2));
      console.error('═══════════════════════════════════════════════════════════');
      console.error('\n');
      
      // Also write to a log file for debugging
      try {
        const fs = await import('fs');
        const path = await import('path');
        const logFile = path.join(process.cwd(), 'webhook-errors.log');
        const logEntry = `\n[${new Date().toISOString()}] WEBHOOK ERROR\nMessage: ${error.message}\nStack: ${error.stack}\nBody: ${JSON.stringify(req.body, null, 2)}\n========================\n`;
        fs.appendFileSync(logFile, logEntry);
      } catch (logError) {
        // Ignore log file errors
      }
      
      const errorTwiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>An error occurred processing your call. Please try again later.</Say>
  <Hangup/>
</Response>`;
      res.type('text/xml');
      res.status(200).send(errorTwiml);
    }
  }

  /**
   * POST /api/v1/webhooks/twilio/recording
   * Handle recording complete webhook
   */
  static async handleRecordingWebhook(req, res, next) {
    logger.debug('\n🎙️  RECORDING WEBHOOK RECEIVED\n');
    try {
      const recordingUrl = req.body.RecordingUrl;
      let callSid = req.query.CallSid || req.body.CallSid;

      logger.debug('📼 Recording URL:', recordingUrl);
      logger.debug('📞 Call SID:', callSid);
      logger.debug('Body:', JSON.stringify(req.body, null, 2));
      
      logger.info({ recordingUrl, callSid }, 'Recording complete webhook');

      if (!recordingUrl) {
        logger.error('No RecordingUrl in recording webhook');
        return res.status(400).json({ error: 'No RecordingUrl provided' });
      }

      // If no CallSid, try to get it from recording
      if (!callSid && recordingUrl) {
        try {
          const recordingSidMatch = recordingUrl.match(/Recordings\/([^\/\?]+)/);
          if (recordingSidMatch) {
            const recordingSid = recordingSidMatch[1];
            const recording = await TwilioService.getRecordingDetails(recordingSid);
            callSid = recording.callSid;
            logger.info({ callSid, recordingSid }, 'Retrieved CallSid from recording');
          }
        } catch (error) {
          logger.warn({ error: error.message }, 'Could not get CallSid from recording');
        }
      }

      // Find call by CallSid
      logger.debug('🔍 Looking for call with CallSid:', callSid);
      let call = null;
      if (callSid) {
        call = await Interaction.findByCallSid(callSid);
      }

      if (!call) {
        console.error('❌ Call not found for recording!');
        logger.error({ callSid }, 'Call not found for recording');
        return res.status(404).json({ error: 'Call not found' });
      }

      logger.debug(`✅ Found call: ${call.id}`);
      
      // Update call with recording URL
      logger.debug('💾 Updating call with recording URL...');
      await Interaction.update(call.id, null, {
        recordingUrl,
        recordingSid: recordingUrl.match(/Recordings\/([^\/\?]+)/)?.[1],
      });
      logger.debug('✅ Call updated with recording URL');

      // Queue processing job (async)
      logger.debug('🚀 Starting call processing...');
      const { processCallWithJobs } = await import('../../jobs/process-call.job.js');
      processCallWithJobs(call.id, recordingUrl)
        .then(() => {
          logger.debug('✅ Call processing started successfully');
        })
        .catch(error => {
          console.error('❌ Background processing failed:', error.message);
          logger.error({ error: error.message, callId: call.id }, 'Background processing failed');
        });

      logger.debug('✅ Recording webhook processed successfully\n');
      res.status(200).json({ success: true, message: 'Recording queued for processing' });
    } catch (error) {
      logger.error({ error: error.message }, 'Error handling recording webhook');
      next(error);
    }
  }

  /**
   * POST /api/v1/webhooks/twilio/dial-complete
   * Handle dial complete webhook (optional)
   */
  static async handleDialComplete(req, res, next) {
    try {
      const { DialCallStatus, DialCallDuration, CallSid } = req.body;

      logger.info({
        callSid: CallSid,
        dialStatus: DialCallStatus,
        duration: DialCallDuration,
      }, 'Dial complete webhook');

      // Update call duration if available
      if (CallSid && DialCallDuration) {
        try {
          const call = await Interaction.findByCallSid(CallSid);
          if (call) {
            await Interaction.update(call.id, null, {
              duration: parseInt(DialCallDuration, 10),
            });
          }
        } catch (error) {
          logger.warn({ error: error.message, callSid: CallSid }, 'Could not update call duration');
        }
      }

      res.status(200).send('OK');
    } catch (error) {
      logger.error({ error: error.message }, 'Error handling dial complete webhook');
      next(error);
    }
  }
}

