import { logger } from '../utils/logger.js';

function sanitizeYealinkText(value) {
  // Yealink config parsing/UI can behave badly with control chars (e.g. CR can overwrite characters).
  // Convert any ASCII control chars (0-31, 127) to spaces and collapse whitespace.
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export class YealinkProvisionService {
  /**
   * Generate a Yealink .cfg provisioning file content.
   *
   * @param {object} opts
   * @param {object} opts.extension      Extension data from FreePBX
   * @param {object} opts.provision      Provision record from our DB
   * @param {object} opts.freepbxSettings User's freepbx_settings
   * @returns {string} .cfg file content
   */
  static generate({ extension, provision, freepbxSettings, provisionSettings }) {
    const ps = provisionSettings || {};
    const ext = extension.extensionId;
    const displayName = sanitizeYealinkText(extension.name || ext);
    const secret = extension.extPassword || '';
    const outboundCid = sanitizeYealinkText(extension.outboundCid || '');

    const sipHost = ps.sip_host || freepbxSettings.ssh_host || freepbxSettings.host || '';
    if (!sipHost) {
      throw new Error('No SIP server host configured (FreePBX SSH host or provision SIP host)');
    }

    const sipPort = (provision?.sipPort ?? ps.default_sip_port ?? 5060);
    const transport = (provision?.transportType ?? ps.default_transport ?? 0);
    const vmCode = ps.voicemail_code || '*97';

    const lines = [
      '#!version:1.0.0.1',
      '',
      '##############################################',
      '## Auto-provisioned by WiseCall',
      `## Extension: ${ext} - ${displayName}`,
      `## Generated: ${new Date().toISOString()}`,
      '##############################################',
      '',
      '## Account 1',
      'account.1.enable = 1',
      `account.1.label = ${ext}`,
      `account.1.display_name = ${displayName}`,
      `account.1.user_name = ${ext}`,
      `account.1.auth_name = ${ext}`,
      `account.1.password = ${secret}`,
      `account.1.sip_server.1.address = ${sipHost}`,
      `account.1.sip_server.1.port = ${sipPort}`,
      `account.1.sip_server.1.transport_type = ${transport}`,
      `account.1.sip_server.1.expires = 3600`,
    ];

    if (outboundCid) {
      lines.push('account.1.cid_source = 2');
      lines.push(`account.1.outbound_cid = ${outboundCid}`);
    }

    lines.push('');
    lines.push('## Voicemail');
    lines.push(`voice_mail.number.1 = ${vmCode}`);
    lines.push('');

    const lineKeys = Array.isArray(provision.lineKeys) ? provision.lineKeys : [];

    lines.push('## Line Keys');
    for (let i = 0; i < 16; i++) {
      const n = i + 1;
      const key = lineKeys[i] || {};
      const keyType = String(key.type || 'disabled');

      if (keyType === 'line') {
        const acct = Number(key.account) || 1;
        const lineLabel = sanitizeYealinkText([ext, displayName].filter(Boolean).join(' ') || ext);
        lines.push(`linekey.${n}.type = 15`);
        lines.push(`linekey.${n}.line = ${acct}`);
        lines.push(`linekey.${n}.value = ${ext}`);
        lines.push(`linekey.${n}.label = ${lineLabel}`);
      } else if (keyType === 'blf') {
        const acct = Number(key.account) || 1;
        const label = sanitizeYealinkText(key.label || '');
        const value = sanitizeYealinkText(key.value || '');
        lines.push(`linekey.${n}.type = 16`);
        lines.push(`linekey.${n}.line = ${acct}`);
        lines.push(`linekey.${n}.value = ${value}`);
        lines.push(`linekey.${n}.label = ${label}`);
      } else {
        lines.push(`linekey.${n}.type = 0`);
        lines.push(`linekey.${n}.line = %NULL%`);
        lines.push(`linekey.${n}.value = %NULL%`);
        lines.push(`linekey.${n}.label = %NULL%`);
      }
    }

    // Phone web UI password (from provision server settings)
    if (ps.default_web_password) {
      lines.push('');
      lines.push('## Phone Web Password');
      lines.push(`static.security.user_name.admin = admin`);
      lines.push(`static.security.user_password = admin:${ps.default_web_password}`);
    }

    // Firmware upgrade URL
    if (ps.firmware_url) {
      lines.push('');
      lines.push('## Firmware');
      lines.push(`static.firmware.url = ${ps.firmware_url}`);
    }

    lines.push('');

    logger.info({ extensionId: ext, mac: provision.macAddress }, 'Generated Yealink provision config');

    return lines.join('\n');
  }
}
