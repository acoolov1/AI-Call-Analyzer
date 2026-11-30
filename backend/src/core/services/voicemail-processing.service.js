import path from 'path';
import fs from 'fs';
import { logger } from '../../utils/logger.js';
import { VoicemailMessage, VOICEMAIL_STATUS } from '../models/VoicemailMessage.js';
import { OpenAIService } from './openai.service.js';
import { FreePbxSshService } from '../../pbx/freepbx/services/freepbx-ssh.service.js';
import { VoicemailEmailService } from './voicemail-email.service.js';

export class VoicemailProcessingService {
  static async downloadVoicemailRecording(remotePath, freepbxSettings) {
    const { default: SftpClient } = await import('ssh2-sftp-client');
    const sshConfig = FreePbxSshService.getSshConfig(freepbxSettings);
    const sftp = new SftpClient(`vm-dl-${Date.now()}`);
    await sftp.connect({ ...sshConfig, privateKey: sshConfig.privateKey });
    try {
      const result = await sftp.get(String(remotePath));
      return Buffer.isBuffer(result) ? result : Buffer.from(result);
    } finally {
      await sftp.end().catch(() => {});
    }
  }

  static async processVoicemailMessage({ id, userId = null, accountId = null, freepbxSettings }) {
    const scope = accountId ? { accountId } : userId ? { userId } : {};
    const vm = await VoicemailMessage.findById(id, scope);
    const resolvedAccountId = accountId || vm.accountId || null;
    if (!vm?.recordingPath) {
      await VoicemailMessage.update(id, scope, {
        status: VOICEMAIL_STATUS.FAILED,
        error: 'Recording path missing',
        processedAt: new Date().toISOString(),
      });
      return { ok: false, error: 'Recording path missing' };
    }

    const ext = path.extname(String(vm.recordingPath)).toLowerCase() || '.wav';
    const tempFilePath = path.join(process.cwd(), `temp-voicemail-${id}${ext}`);

    try {
      await VoicemailMessage.update(id, scope, { status: VOICEMAIL_STATUS.PROCESSING, error: null });

      const openaiSettings = resolvedAccountId
        ? await OpenAIService.getSettingsForAccount(resolvedAccountId)
        : await OpenAIService.getSettingsForUser(userId);
      const audioBuffer = await this.downloadVoicemailRecording(vm.recordingPath, freepbxSettings);

      const transcription = await OpenAIService.transcribeAudio(audioBuffer, tempFilePath, openaiSettings);
      const transcriptText = transcription?.text || '';

      await VoicemailMessage.update(id, scope, {
        transcript: transcriptText,
        analysis: '',
        status: VOICEMAIL_STATUS.COMPLETED,
        processedAt: new Date().toISOString(),
        error: null,
      });

      try {
        const updated = await VoicemailMessage.findById(id, scope);
        await VoicemailEmailService.maybeSendVoicemailEmail({
          vm: updated,
          accountId: resolvedAccountId,
          freepbxSettings,
        });
      } catch (emailErr) {
        logger.error(
          { id, accountId: resolvedAccountId, error: emailErr?.message },
          'Voicemail email notification failed (non-fatal)'
        );
      }

      return { ok: true };
    } catch (error) {
      logger.error({ id, userId, accountId: resolvedAccountId, error: error?.message }, 'Voicemail processing failed');
      await VoicemailMessage.update(id, scope, {
        status: VOICEMAIL_STATUS.FAILED,
        error: error?.message || String(error),
        processedAt: new Date().toISOString(),
      }).catch(() => {});
      return { ok: false, error: error?.message || String(error) };
    } finally {
      try {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
      } catch {}
    }
  }
}

