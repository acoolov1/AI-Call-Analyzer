import { logger } from '../../utils/logger.js';
import { ExtensionDisplayNameService } from './extension-display-name.service.js';
import { resolveYealinkTimezone } from '../../utils/yealink-timezone.js';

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
   * @param {string} [opts.timezone]     IANA timezone of the device's site
   * @returns {string} .cfg file content
   */
  static generate({ extension, provision, freepbxSettings, provisionSettings, timezone }) {
    const device = {
      mac: provision?.macAddress || provision?.mac || '',
      model: provision?.model || provision?.deviceModel || null,
      sipPort: provision?.sipPort ?? null,
      transportType: provision?.transportType ?? null,
      lineKeys: Array.isArray(provision?.lineKeys) ? provision.lineKeys : [],
      webPassword: provision?.webPassword ?? null,
    };
    const assignedExtensions = [
      {
        extNumber: String(extension?.extensionId || ''),
        accountIndex: 1,
        name: extension?.name ?? null,
        outboundCid: extension?.outboundCid ?? '',
        sipSecret: extension?.extPassword ?? '',
      },
    ];
    return YealinkProvisionService.generateForDevice({ device, assignedExtensions, freepbxSettings, provisionSettings, timezone });
  }

  /**
   * Generate a Yealink .cfg for a device that can have multiple SIP accounts.
   *
   * @param {object} opts
   * @param {object} opts.device
   * @param {Array<{extNumber: string, accountIndex: number, name?: string|null, assignedUserName?: string|null, outboundCid?: string, sipSecret?: string}>} opts.assignedExtensions
   * @param {object} opts.freepbxSettings
   * @param {object} opts.provisionSettings
   * @param {string} [opts.timezone] IANA timezone of the device's site (e.g. "America/New_York"); defaults to UTC.
   */
  static generateForDevice({ device, assignedExtensions, freepbxSettings, provisionSettings, timezone, sipHost: sipHostOverride }) {
    const ps = provisionSettings || {};
    const dev = device || {};
    const accounts = Array.isArray(assignedExtensions) ? assignedExtensions : [];
    const ordered = accounts
      .map((a) => ({
        extNumber: String(a?.extNumber || '').trim(),
        accountIndex: Number(a?.accountIndex) || 1,
        name: a?.name ?? null,
        assignedUserName: a?.assignedUserName ?? null,
        type: a?.type ?? 'user',
        outboundCid: a?.outboundCid ?? '',
        sipSecret: a?.sipSecret ?? '',
        // Asterisk registers as "<tag>-<ext>"; FreePBX uses the bare extension. When the
        // caller omits authId we fall back to the bare extension (FreePBX output unchanged).
        authId: a?.authId != null && String(a.authId).trim() ? String(a.authId).trim() : null,
      }))
      .filter((a) => a.extNumber && /^\d+$/.test(a.extNumber))
      .sort((a, b) => a.accountIndex - b.accountIndex);

    const sipHost = (sipHostOverride != null && String(sipHostOverride).trim())
      ? String(sipHostOverride).trim()
      : (ps.sip_host || freepbxSettings?.ssh_host || freepbxSettings?.host || '');
    if (!sipHost) {
      throw new Error('No SIP server host configured (FreePBX SSH host or provision SIP host)');
    }

    const sipPort = dev.sipPort ?? dev.sip_port ?? ps.default_sip_port ?? 5060;
    const transport = dev.transportType ?? dev.transport_type ?? ps.default_transport ?? 0;
    const vmCode = ps.voicemail_code || '*97';
    const resolvedWebPassword =
      (dev.webPassword != null && String(dev.webPassword).trim().length ? String(dev.webPassword).trim() : '') ||
      (ps.default_web_password != null && String(ps.default_web_password).trim().length ? String(ps.default_web_password).trim() : '');

    const lines = [
      '#!version:1.0.0.1',
      '',
      '##############################################',
      '## Auto-provisioned by WiseCall',
      `## Device MAC: ${String(dev.mac || '').toUpperCase()}`,
      `## Accounts: ${ordered.length}`,
      `## Generated: ${new Date().toISOString()}`,
      '##############################################',
      '',
    ];

    for (const acct of ordered) {
      const n = acct.accountIndex;
      const displayName = sanitizeYealinkText(
        ExtensionDisplayNameService.resolveProvisionDisplayName({
          displayName: acct.name,
          assignedUserName: acct.assignedUserName,
          extNumber: acct.extNumber,
          type: acct.type,
        })
      );
      const outboundCid = sanitizeYealinkText(acct.outboundCid || '');
      const secret = String(acct.sipSecret || '');
      // SIP registration/auth identity: the full Asterisk device username when provided,
      // otherwise the bare extension (FreePBX). The on-screen label stays the extension.
      const authId = acct.authId || acct.extNumber;

      lines.push(`## Account ${n}`);
      lines.push(`account.${n}.enable = 1`);
      lines.push(`account.${n}.label = ${acct.extNumber}`);
      lines.push(`account.${n}.display_name = ${displayName}`);
      lines.push(`account.${n}.user_name = ${authId}`);
      lines.push(`account.${n}.auth_name = ${authId}`);
      lines.push(`account.${n}.password = ${secret}`);
      lines.push(`account.${n}.sip_server.1.address = ${sipHost}`);
      lines.push(`account.${n}.sip_server.1.port = ${sipPort}`);
      lines.push(`account.${n}.sip_server.1.transport_type = ${transport}`);
      lines.push(`account.${n}.sip_server.1.expires = 3600`);

      if (outboundCid) {
        lines.push(`account.${n}.cid_source = 2`);
        lines.push(`account.${n}.outbound_cid = ${outboundCid}`);
      }

      lines.push('');
    }

    // Disable every account slot we did NOT populate (Yealink supports up to 16). This keeps
    // the .cfg fully declarative: going from multiple accounts back to one wipes the stale
    // slots instead of leaving a previously-provisioned account (e.g. a 2nd line) registered.
    // Writing enable=0 for slots beyond a model's capacity is harmless (ignored by the phone).
    const populatedIndexes = new Set(ordered.map((a) => a.accountIndex));
    const unusedSlots = [];
    for (let n = 1; n <= 16; n++) {
      if (populatedIndexes.has(n)) continue;
      unusedSlots.push(n);
    }
    if (unusedSlots.length) {
      lines.push('## Unused accounts (cleared)');
      for (const n of unusedSlots) {
        lines.push(`account.${n}.enable = 0`);
        lines.push(`account.${n}.label = %NULL%`);
        lines.push(`account.${n}.display_name = %NULL%`);
        lines.push(`account.${n}.user_name = %NULL%`);
        lines.push(`account.${n}.auth_name = %NULL%`);
        lines.push(`account.${n}.password = %NULL%`);
      }
      lines.push('');
    }

    lines.push('## Voicemail');
    lines.push(`voice_mail.number.1 = ${vmCode}`);
    lines.push('');

    // Time & date: sync clock via NTP and set the site's timezone.
    // Time is always displayed in 12-hour format per WiseCall policy.
    const tz = resolveYealinkTimezone(timezone);
    lines.push('## Time / Date');
    lines.push('local_time.manual_time_enable = 0');
    lines.push('local_time.ntp_server1 = pool.ntp.org');
    lines.push('local_time.ntp_server2 = time.nist.gov');
    lines.push('local_time.interval = 1000');
    lines.push(`local_time.time_zone = ${tz.timeZone}`);
    if (tz.timeZoneName) {
      lines.push(`local_time.time_zone_name = ${tz.timeZoneName}`);
    }
    lines.push(`local_time.summer_time = ${tz.summerTime}`);
    lines.push('local_time.time_format = 0');
    lines.push('');

    const lineKeys = Array.isArray(dev.lineKeys) ? dev.lineKeys : [];
    const byAccount = new Map(ordered.map((a) => [a.accountIndex, a]));

    lines.push('## Line Keys');
    for (let i = 0; i < 16; i++) {
      const n = i + 1;
      const key = lineKeys[i] || {};
      const keyType = String(key.type || 'disabled');

      if (keyType === 'line') {
        const acctIdx = Number(key.account) || 1;
        const acct = byAccount.get(acctIdx) || ordered[0] || null;
        const ext = acct?.extNumber || (ordered[0]?.extNumber || '');
        const label = sanitizeYealinkText(
          acct ? [acct.extNumber, acct.name || ''].filter(Boolean).join(' ') : ext
        );
        lines.push(`linekey.${n}.type = 15`);
        lines.push(`linekey.${n}.line = ${acctIdx}`);
        lines.push(`linekey.${n}.value = ${ext}`);
        lines.push(`linekey.${n}.label = ${label || ext}`);
      } else if (keyType === 'blf') {
        const acctIdx = Number(key.account) || 1;
        const label = sanitizeYealinkText(key.label || '');
        const value = sanitizeYealinkText(key.value || '');
        lines.push(`linekey.${n}.type = 16`);
        lines.push(`linekey.${n}.line = ${acctIdx}`);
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
    if (resolvedWebPassword) {
      lines.push('');
      lines.push('## Phone Web Password');
      lines.push(`static.security.user_name.admin = admin`);
      lines.push(`static.security.user_password = admin:${sanitizeYealinkText(resolvedWebPassword)}`);
    }

    // Firmware upgrade URL
    if (ps.firmware_url) {
      lines.push('');
      lines.push('## Firmware');
      lines.push(`static.firmware.url = ${ps.firmware_url}`);
    }

    lines.push('');
    logger.info({ mac: dev.mac, accountCount: ordered.length, timezone: timezone || 'UTC' }, 'Generated Yealink provision config');
    return lines.join('\n');
  }
}
