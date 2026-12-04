import { Queue, Worker } from 'bullmq';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

// Redis connection config
let connection = null;
let redisAvailable = false;

// Test Redis connection
async function testRedisConnection() {
  try {
    const Redis = (await import('ioredis')).default;
    const testRedis = new Redis(config.redis.url, {
      maxRetriesPerRequest: 1,
      retryStrategy: () => null, // Don't retry
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 2000,
    });
    
    // Suppress error events during test
    testRedis.on('error', () => {}); // Silently ignore errors during test
    
    await testRedis.connect();
    await testRedis.ping();
    await testRedis.quit();
    
    // If we get here, Redis is available
    connection = {
      host: config.redis.url.includes('://') 
        ? new URL(config.redis.url).hostname 
        : 'localhost',
      port: config.redis.url.includes('://')
        ? parseInt(new URL(config.redis.url).port) || 6379
        : 6379,
      password: config.redis.url.includes('@')
        ? config.redis.url.split('@')[0].split(':')[2]
        : undefined,
      maxRetriesPerRequest: 3,
      retryStrategy: (times) => {
        if (times > 3) return null;
        return Math.min(times * 200, 2000);
      },
    };
    
    redisAvailable = true;
    return true;
  } catch (error) {
    redisAvailable = false;
    return false;
  }
}

// Lazy initialization - only create queues if Redis is available
let transcriptionQueue = null;
let analysisQueue = null;

// Workers
let transcriptionWorker = null;
let analysisWorker = null;

/**
 * Initialize workers
 */
export async function initializeWorkers() {
  // Test Redis connection first
  const redisOk = await testRedisConnection();
  
  if (!redisOk) {
    logger.warn('Redis not available - background jobs disabled. App will work but call processing will be synchronous.');
    return false;
  }
  
  // Create queues only if Redis is available
  if (!transcriptionQueue) {
    transcriptionQueue = new Queue('transcription', { connection });
    analysisQueue = new Queue('analysis', { connection });
  }
  
  // Transcription worker
  transcriptionWorker = new Worker(
    'transcription',
    async (job) => {
      const { callId, recordingUrl } = job.data;
      
      logger.info({ jobId: job.id, callId }, 'Processing transcription job');
      
      // Get platform-wide OpenAI settings (configured by admin)
      const { OpenAIService } = await import('../core/services/openai.service.js');
      const openaiSettings = await OpenAIService.getPlatformSettings();
      
      // Download and transcribe
      const path = await import('path');
      const fs = await import('fs');
      
      const { OpenAIService: OpenAIServiceForTranscribe } = await import('../core/services/openai.service.js');
      const { PciRedactionService } = await import('../core/services/pci-redaction.service.js');
      const { Interaction } = await import('../core/models/Interaction.js');
      const { REDACTION_STATUS } = await import('../utils/constants.js');
      
      const tempFilePath = path.join(process.cwd(), `temp-recording-${callId}.wav`);
      const audioRes = await fetch(recordingUrl);
      if (!audioRes.ok) throw new Error(`Failed to download recording (${audioRes.status})`);
      const audioBuffer = Buffer.from(await audioRes.arrayBuffer());
      const transcription = await OpenAIServiceForTranscribe.transcribeAudio(audioBuffer, tempFilePath, openaiSettings);
      const transcriptText = transcription?.text || '';

      // Apply PII/PCI transcript sanitization + (optional) audio muting
      const sanitizedTranscript = PciRedactionService.sanitizeTranscriptText(transcriptText);
      const detection = PciRedactionService.detectSensitiveSpans(transcriptText, transcription?.words || []);
      
      // Check if text was sanitized (compare before/after)
      const textWasSanitized = sanitizedTranscript !== transcriptText;

      if (detection.spans.length > 0) {
        try {
          // Mute sensitive spans in audio and store locally so /audio/:id can serve redacted audio for Twilio calls.
          const redactionResult = await PciRedactionService.redactAudioWithFfmpeg(audioBuffer, detection.spans);

          const redactedDir = path.join(process.cwd(), 'redacted-audio');
          if (!fs.existsSync(redactedDir)) {
            fs.mkdirSync(redactedDir, { recursive: true });
          }
          const redactedPath = path.join(redactedDir, `${callId}.wav`);
          fs.writeFileSync(redactedPath, redactionResult.buffer);

          const cleanSegments = detection.spans.map(s => ({
            start: Number(s.start) || 0,
            end: Number(s.end) || 0,
            reason: String(s.reason || 'unknown'),
          }));

          await Interaction.update(callId, null, {
            redactionStatus: REDACTION_STATUS.COMPLETED,
            redacted: true,
            redactedSegments: JSON.stringify(cleanSegments),
            redactedAt: new Date().toISOString(),
            // For Twilio calls, store local path to serve muted audio
            recordingPath: redactedPath,
          });
        } catch (error) {
          logger.error({ error: error.message, callId }, 'Redaction/muting failed in transcription worker');
          await Interaction.update(callId, null, {
            redactionStatus: REDACTION_STATUS.FAILED,
          }).catch(() => {});
        }
      } else if (textWasSanitized) {
        // No audio spans, but text was sanitized (e.g., DOB with no detectable audio timeline)
        await Interaction.update(callId, null, {
          redactionStatus: REDACTION_STATUS.COMPLETED,
          redacted: true,
          redactedSegments: JSON.stringify([]),
          redactedAt: new Date().toISOString(),
        }).catch(() => {});
      } else {
        // Mark as not needed (no redaction required)
        await Interaction.update(callId, null, {
          redactionStatus: REDACTION_STATUS.NOT_NEEDED,
          redacted: false,
          redactedSegments: JSON.stringify([]),
          redactedAt: null,
        }).catch(() => {});
      }
      
      // Clean up temp file
      if (fs.existsSync(tempFilePath)) {
        fs.unlinkSync(tempFilePath);
      }
      
      return { transcript: sanitizedTranscript, transcriptionMeta: { words: transcription?.words || [], segments: transcription?.segments || [] } };
    },
    {
      connection,
      concurrency: 2,
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 50 },
    }
  );

  transcriptionWorker.on('completed', (job) => {
    logger.info({ jobId: job.id }, 'Transcription job completed');
  });

  transcriptionWorker.on('failed', (job, err) => {
    logger.error({ jobId: job.id, error: err.message }, 'Transcription job failed');
  });

  // Analysis worker
  analysisWorker = new Worker(
    'analysis',
    async (job) => {
      const { CallProcessingService } = await import('../core/services/call-processing.service.js');
      const { callId, transcript } = job.data;
      
      logger.info({ jobId: job.id, callId }, 'Processing analysis job');
      
      // Get platform-wide OpenAI settings (configured by admin)
      const { OpenAIService } = await import('../core/services/openai.service.js');
      const openaiSettings = await OpenAIService.getPlatformSettings();
      
      // Analyze transcript
      const analysisResult = await OpenAIService.analyzeTranscript(transcript, openaiSettings);
      const analysisText =
        typeof analysisResult === 'string' ? analysisResult : (analysisResult?.text || '');
      const parsed = OpenAIService.parseAnalysis(analysisText);
      const usage = typeof analysisResult === 'string' ? null : (analysisResult?.usage || null);
      const usedModel = typeof analysisResult === 'string' ? null : (analysisResult?.model || null);
      const gptInputTokens = usage?.prompt_tokens ?? null;
      const gptOutputTokens = usage?.completion_tokens ?? null;
      const gptTotalTokens = usage?.total_tokens ?? null;
      
      // Update call and save metadata
      const { Interaction } = await import('../core/models/Interaction.js');
      const { CALL_STATUS } = await import('../utils/constants.js');
      
      await Interaction.update(callId, null, {
        transcript,
        analysis: analysisText,
        status: CALL_STATUS.COMPLETED,
        processedAt: new Date().toISOString(),
        ...(usedModel ? { gptModel: usedModel } : {}),
        ...(Number.isFinite(gptInputTokens) ? { gptInputTokens } : {}),
        ...(Number.isFinite(gptOutputTokens) ? { gptOutputTokens } : {}),
        ...(Number.isFinite(gptTotalTokens) ? { gptTotalTokens } : {}),
      });
      
      await CallProcessingService.saveCallMetadata(callId, parsed);
      
      return { analysis: analysisText, metadata: parsed };
    },
    {
      connection,
      concurrency: 2,
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 50 },
    }
  );

  analysisWorker.on('completed', (job) => {
    logger.info({ jobId: job.id }, 'Analysis job completed');
  });

  analysisWorker.on('failed', (job, err) => {
    logger.error({ jobId: job.id, error: err.message }, 'Analysis job failed');
  });

  logger.info('Background job workers initialized with Redis');
  return true;
}

/**
 * Queue transcription job
 */
export async function queueTranscription(callId, recordingUrl) {
  if (!redisAvailable || !transcriptionQueue) {
    // Fallback to synchronous processing
    logger.info({ callId }, 'Redis not available, processing synchronously');
    const { CallProcessingService } = await import('../core/services/call-processing.service.js');
    const { OpenAIService } = await import('../core/services/openai.service.js');
    
    // Get platform-wide OpenAI settings (configured by admin)
    const openaiSettings = await OpenAIService.getPlatformSettings();
    
    return await CallProcessingService.processRecording(callId, { recordingUrl, openaiSettings });
  }
  
  const job = await transcriptionQueue.add(
    'transcribe',
    { callId, recordingUrl },
    {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 2000,
      },
    }
  );

  logger.info({ jobId: job.id, callId }, 'Queued transcription job');
  return job;
}

/**
 * Queue analysis job
 */
export async function queueAnalysis(callId, transcript) {
  if (!redisAvailable || !analysisQueue) {
    // Fallback to synchronous processing
    logger.info({ callId }, 'Redis not available, processing synchronously');
    const { OpenAIService } = await import('../core/services/openai.service.js');
    const { Interaction } = await import('../core/models/Interaction.js');
    const { CallProcessingService } = await import('../core/services/call-processing.service.js');
    const { CALL_STATUS } = await import('../utils/constants.js');
    
    const analysisResult = await OpenAIService.analyzeTranscript(transcript);
    const analysisText =
      typeof analysisResult === 'string' ? analysisResult : (analysisResult?.text || '');
    const parsed = OpenAIService.parseAnalysis(analysisText);
    const usage = typeof analysisResult === 'string' ? null : (analysisResult?.usage || null);
    const usedModel = typeof analysisResult === 'string' ? null : (analysisResult?.model || null);
    const gptInputTokens = usage?.prompt_tokens ?? null;
    const gptOutputTokens = usage?.completion_tokens ?? null;
    const gptTotalTokens = usage?.total_tokens ?? null;
    
    await Interaction.update(callId, null, {
      transcript,
      analysis: analysisText,
      status: CALL_STATUS.COMPLETED,
      processedAt: new Date().toISOString(),
      ...(usedModel ? { gptModel: usedModel } : {}),
      ...(Number.isFinite(gptInputTokens) ? { gptInputTokens } : {}),
      ...(Number.isFinite(gptOutputTokens) ? { gptOutputTokens } : {}),
      ...(Number.isFinite(gptTotalTokens) ? { gptTotalTokens } : {}),
    });
    
    await CallProcessingService.saveCallMetadata(callId, parsed);
    return { analysis: analysisText, metadata: parsed };
  }
  
  const job = await analysisQueue.add(
    'analyze',
    { callId, transcript },
    {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 2000,
      },
    }
  );

  logger.info({ jobId: job.id, callId }, 'Queued analysis job');
  return job;
}

/**
 * Close all queues and workers
 */
export async function closeQueues() {
  if (transcriptionQueue) {
    await transcriptionQueue.close().catch(() => {});
  }
  if (analysisQueue) {
    await analysisQueue.close().catch(() => {});
  }
  if (transcriptionWorker) {
    await transcriptionWorker.close().catch(() => {});
  }
  if (analysisWorker) {
    await analysisWorker.close().catch(() => {});
  }
  logger.info('All queues and workers closed');
}

