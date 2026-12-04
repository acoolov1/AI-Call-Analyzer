import { Device, normalizeMac } from '../models/Device.js';
import { DeviceExtension } from '../models/DeviceExtension.js';
import { DeviceProvisionLog } from '../models/DeviceProvisionLog.js';
import { AccountSettings } from '../models/AccountSettings.js';
import { GlobalSettings } from '../models/GlobalSettings.js';
import { Account } from '../models/Account.js';
import { Site } from '../models/Site.js';
import { FreepbxGraphqlService } from '../../pbx/freepbx/services/freepbx-graphql.service.js';
import { Extension } from '../models/Extension.js';
import { AsteriskTenant } from '../../pbx/asterisk/tenant/tenant.model.js';
import { bindPhoneAssignmentsToAsterisk, syncAtaPortsToAsterisk, buildAsteriskAtaPorts, buildAsteriskYealinkAccounts } from '../../pbx/asterisk/devices/asterisk-device-link.service.js';
import { YealinkProvisionService } from '../services/yealink-provision.service.js';
import { AudiocodesProvisionService } from '../services/audiocodes-provision.service.js';
import { AdtranProvisionService } from '../services/adtran-provision.service.js';
import { ExtensionDisplayNameService } from '../services/extension-display-name.service.js';
import { BadRequestError, ForbiddenError } from '../../utils/errors.js';
import { resolveTargetAccountId } from '../../utils/account-scope.js';
import { logger } from '../../utils/logger.js';
import { requirePermission } from '../../utils/require-permission.js';
import { hasPermission } from '../../utils/require-permission.js';

const MAC_REGEX = /^[0-9a-f]{12}$/i;

function normalizeDeviceType(type) {
  return type === 'ata' ? 'ata' : 'phone';
}

function getDeviceTypePermission(type, action) {
  return `devices.${normalizeDeviceType(type)}.${action}`;
}

async function requireDeviceTypePermission(req, type, action) {
  const allowed = await hasPermission(req, getDeviceTypePermission(type, action));
  if (!allowed) {
    throw new ForbiddenError('You do not have permission to perform this action for this device type');
  }
}

async function resolveContext(req) {
  const accountId = await resolveTargetAccountId(req);
  if (!accountId) {
    throw new Error('Account context is required.');
  }
  const primarySite = await Site.findPrimaryByAccountId(accountId);
  return { accountId, siteId: primarySite?.id || null };
}

async function resolveDeviceSiteId({ accountId, requestedSiteId, fallbackSiteId }) {
  const candidate = String(requestedSiteId || fallbackSiteId || '').trim();
  if (candidate) {
    const site = await Site.findById(candidate);
    if (site.accountId !== accountId) {
      throw new BadRequestError('Selected site does not belong to this account.');
    }
    return site.id;
  }

  const primarySite = await Site.findPrimaryByAccountId(accountId);
  if (!primarySite?.id) {
    throw new BadRequestError('No site is configured for this account.');
  }
  return primarySite.id;
}

/** PBX platform for an account ('freepbx' | 'asterisk'); defaults to 'freepbx'. */
async function resolvePlatform(accountId) {
  try {
    const account = await Account.findById(accountId);
    return account?.pbxPlatform || 'freepbx';
  } catch {
    return 'freepbx';
  }
}

/** The account's active Asterisk tenant, or a clean error when it isn't connected. */
async function resolveAsteriskTenantOrThrow(accountId) {
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  if (!tenant) {
    throw new BadRequestError('This account is not connected to an Asterisk tenant.');
  }
  return tenant;
}


export class DevicesController {
  static async list(req, res, next) {
    try {
      await requirePermission(req, 'devices.view');
      const { accountId } = await resolveContext(req);

      const devices = await Device.listByAccount(accountId);
      const visibleDevices = [];
      for (const device of devices) {
        if (await hasPermission(req, getDeviceTypePermission(device.type, 'view'))) {
          visibleDevices.push(device);
        }
      }
      const deviceIds = visibleDevices.map((d) => d.id);
      const [assignedByDevice, latestByDevice] = await Promise.all([
        DeviceExtension.listAssignedExtensionsByAccount(accountId),
        DeviceProvisionLog.findLatestByDeviceIds(deviceIds),
      ]);

      const out = visibleDevices.map((d) => {
        const assigned = assignedByDevice.get(d.id) || [];
        const last = latestByDevice.get(d.id) || null;
        return {
          ...d,
          assignedExtensions: assigned.map((a) => a.extNumber),
          assignments: assigned,
          lastProvision: last
            ? { status: last.status, remoteIp: last.remoteIp, createdAt: last.createdAt, extensions: last.extensions }
            : null,
        };
      });

      return res.json({ success: true, data: { totalCount: out.length, devices: out } });
    } catch (err) {
      next(err);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'devices.edit');
      const { accountId, siteId: fallbackSiteId } = await resolveContext(req);

      const { type, make, label, mac, model, login, siteId, sipDomain, sipPort, transportType, autoDialPorts, webPassword, lineKeys, ataPorts, assignments, assignedExtensions } = req.body || {};
      const cleanedMac = normalizeMac(mac);
      if (!MAC_REGEX.test(cleanedMac)) {
        return res.status(400).json({ success: false, error: 'Invalid MAC address. Must be 12 hex characters.' });
      }

      const deviceType = type === 'ata' ? 'ata' : 'phone';
      await requireDeviceTypePermission(req, deviceType, 'edit');
      const resolvedSiteId = await resolveDeviceSiteId({ accountId, requestedSiteId: siteId, fallbackSiteId });

      const platform = await resolvePlatform(accountId);
      const asteriskTenant = platform === 'asterisk' ? await resolveAsteriskTenantOrThrow(accountId) : null;

      if (deviceType === 'ata' && Array.isArray(ataPorts) && ataPorts.length > 0) {
        if (platform === 'asterisk') {
          try {
            const result = await syncAtaPortsToAsterisk({ tenant: asteriskTenant, ataPorts });
            logger.info({ accountId, mac: cleanedMac, created: result.created }, 'ATA extensions synced to Asterisk before device create');
          } catch (err) {
            logger.error({ err: err?.message, accountId, mac: cleanedMac }, 'ATA extension Asterisk sync failed');
            return res.status(400).json({ success: false, error: err?.message || 'Failed to sync extensions in Asterisk.' });
          }
        } else {
          const ataExts = extractAtaExtensionsForSync(ataPorts);
          if (ataExts.length > 0) {
            const freepbxSettings = await AccountSettings.getFreepbxSettings(accountId);
            if (!freepbxSettings?.graphql_client_id || !freepbxSettings?.graphql_client_secret) {
              return res.status(400).json({ success: false, error: 'FreePBX GraphQL credentials are required to sync ATA extensions.' });
            }
            try {
              const result = await syncAtaExtensionsViaGraphql(freepbxSettings, ataExts, accountId);
              logger.info({ accountId, mac: cleanedMac, created: result.created, updated: result.updated }, 'ATA extensions synced via GraphQL before device create');
            } catch (err) {
              logger.error({ err: err?.message, accountId, mac: cleanedMac }, 'ATA extension GraphQL batch sync failed');
              return res.status(400).json({ success: false, error: err?.message || 'Failed to sync extensions in FreePBX.' });
            }
          }
        }
      }

      const device = await Device.createForAccount(accountId, resolvedSiteId, { type: deviceType, make, label, mac: cleanedMac, model, login, sipDomain, sipPort, transportType, autoDialPorts, webPassword, lineKeys, ataPorts }, { userId: req.user?.id || null });

      if (deviceType === 'phone') {
        let normalizedAssignments = normalizeAssignments({ assignments, assignedExtensions });
        if (platform === 'asterisk' && normalizedAssignments.length) {
          const bound = await bindPhoneAssignmentsToAsterisk({ tenant: asteriskTenant, accountId, deviceId: device.id, assignments: normalizedAssignments });
          normalizedAssignments = bound.assignments;
        }
        if (normalizedAssignments.length) {
          await DeviceExtension.replaceAssignmentsForDevice(accountId, device.id, normalizedAssignments);
        }
      }

      const savedAssignments = await DeviceExtension.listByDevice(accountId, device.id);
      return res.json({ success: true, data: { device, assignments: savedAssignments } });
    } catch (err) {
      if (err?.code === '23505') {
        return res.status(409).json({ success: false, error: 'This MAC address is already assigned to another device.' });
      }
      logger.error({ err: err?.message }, 'Device create failed');
      next(err);
    }
  }

  static async update(req, res, next) {
    try {
      await requirePermission(req, 'devices.edit');
      const { accountId, siteId: fallbackSiteId } = await resolveContext(req);
      const { deviceId } = req.params;

      const { type, make, label, mac, model, login, siteId, sipDomain, sipPort, transportType, autoDialPorts, webPassword, lineKeys, ataPorts, assignments, assignedExtensions } = req.body || {};
      if (mac !== undefined) {
        const cleanedMac = normalizeMac(mac);
        if (!MAC_REGEX.test(cleanedMac)) {
          return res.status(400).json({ success: false, error: 'Invalid MAC address. Must be 12 hex characters.' });
        }
      }

      const existingDevice = await Device.findByIdForAccount(accountId, deviceId);
      if (!existingDevice) {
        return res.status(404).json({ success: false, error: 'Device not found' });
      }
      await requireDeviceTypePermission(req, existingDevice.type, 'edit');
      const nextDeviceType = type === undefined ? existingDevice.type : normalizeDeviceType(type);
      await requireDeviceTypePermission(req, nextDeviceType, 'edit');
      const resolvedSiteId = siteId !== undefined
        ? await resolveDeviceSiteId({ accountId, requestedSiteId: siteId, fallbackSiteId })
        : undefined;

      const platform = await resolvePlatform(accountId);
      const asteriskTenant = platform === 'asterisk' ? await resolveAsteriskTenantOrThrow(accountId) : null;

      if (nextDeviceType === 'ata' && Array.isArray(ataPorts) && ataPorts.length > 0) {
        if (platform === 'asterisk') {
          try {
            const result = await syncAtaPortsToAsterisk({ tenant: asteriskTenant, ataPorts });
            logger.info({ accountId, deviceId, created: result.created }, 'ATA extensions synced to Asterisk before device update');
          } catch (err) {
            logger.error({ err: err?.message, accountId, deviceId }, 'ATA extension Asterisk sync failed');
            return res.status(400).json({ success: false, error: err?.message || 'Failed to sync extensions in Asterisk.' });
          }
        } else {
          const ataExts = extractAtaExtensionsForSync(ataPorts);
          if (ataExts.length > 0) {
            const freepbxSettings = await AccountSettings.getFreepbxSettings(accountId);
            if (!freepbxSettings?.graphql_client_id || !freepbxSettings?.graphql_client_secret) {
              return res.status(400).json({ success: false, error: 'FreePBX GraphQL credentials are required to sync ATA extensions.' });
            }
            try {
              const result = await syncAtaExtensionsViaGraphql(freepbxSettings, ataExts, accountId);
              logger.info({ accountId, deviceId, created: result.created, updated: result.updated }, 'ATA extensions synced via GraphQL before device update');
            } catch (err) {
              logger.error({ err: err?.message, accountId, deviceId }, 'ATA extension GraphQL batch sync failed');
              return res.status(400).json({ success: false, error: err?.message || 'Failed to sync extensions in FreePBX.' });
            }
          }
        }
      }

      const device = await Device.updateForAccount(accountId, deviceId, { type, make, label, mac, model, login, siteId: resolvedSiteId, sipDomain, sipPort, transportType, autoDialPorts, webPassword, lineKeys, ataPorts });
      if (!device) {
        return res.status(404).json({ success: false, error: 'Device not found' });
      }

      if (device.type !== 'ata') {
        if (assignments !== undefined || assignedExtensions !== undefined) {
          let normalizedAssignments = normalizeAssignments({ assignments, assignedExtensions });
          if (platform === 'asterisk' && normalizedAssignments.length) {
            const bound = await bindPhoneAssignmentsToAsterisk({ tenant: asteriskTenant, accountId, deviceId, assignments: normalizedAssignments });
            normalizedAssignments = bound.assignments;
          }
          await DeviceExtension.replaceAssignmentsForDevice(accountId, deviceId, normalizedAssignments);
        }
      }

      const savedAssignments = await DeviceExtension.listByDevice(accountId, deviceId);
      return res.json({ success: true, data: { device, assignments: savedAssignments } });
    } catch (err) {
      if (err?.code === '23505') {
        return res.status(409).json({ success: false, error: 'This MAC address is already assigned to another device.' });
      }
      logger.error({ err: err?.message, deviceId: req.params?.deviceId }, 'Device update failed');
      next(err);
    }
  }

  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'devices.delete');
      const { accountId } = await resolveContext(req);
      const { deviceId } = req.params;
      const device = await Device.findByIdForAccount(accountId, deviceId);
      if (!device) return res.status(404).json({ success: false, error: 'Device not found' });
      await requireDeviceTypePermission(req, device.type, 'delete');
      const ok = await Device.deleteForAccount(accountId, deviceId);
      if (!ok) return res.status(404).json({ success: false, error: 'Device not found' });
      return res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }

  static async download(req, res, next) {
    try {
      await requirePermission(req, 'devices.view');
      const { accountId } = await resolveContext(req);
      const { deviceId } = req.params;

      const device = await Device.findByIdForAccount(accountId, deviceId);
      if (!device) {
        return res.status(404).json({ success: false, error: 'Device not found' });
      }
      await requireDeviceTypePermission(req, device.type, 'view');

      const platform = await resolvePlatform(accountId);

      // --- Asterisk path: credentials + host come from the Asterisk DB + global settings ---
      if (platform === 'asterisk') {
        const tenant = await resolveAsteriskTenantOrThrow(accountId);
        const provisionSettings = await GlobalSettings.getProvisionSettings();
        const sipHost = tenant.domain;
        const ataBaseName = device.label && String(device.label).trim()
          ? String(device.label).trim().replace(/[/\\?*:"<>|]/g, '_') : 'nolabel';

        if (device.type === 'ata' && device.make === 'Audiocodes') {
          const ataPorts = await buildAsteriskAtaPorts(tenant, device.ataPorts);
          const cfg = AudiocodesProvisionService.generateForDevice({ device: { ...device, ataPorts }, provisionSettings, sipHost });
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${ataBaseName}.ini"`);
          return res.send(cfg);
        }
        if (device.type === 'ata' && device.make === 'Adtran' && String(device.model || '').toLowerCase() === '924e') {
          const ataPorts = await buildAsteriskAtaPorts(tenant, device.ataPorts);
          const cfg = AdtranProvisionService.generateForDevice({ device: { ...device, ataPorts }, provisionSettings, sipHost });
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${ataBaseName}.txt"`);
          return res.send(cfg);
        }
        if (device.type === 'ata') {
          return res.status(400).json({ success: false, error: 'Config generation for this ATA make is not yet supported.' });
        }

        const asteriskAssignments = await DeviceExtension.listByDevice(accountId, deviceId);
        const assignedExtensions = await buildAsteriskYealinkAccounts(tenant, asteriskAssignments);
        const timezone = await Site.resolveTimezone(accountId, device.siteId);
        const cfg = YealinkProvisionService.generateForDevice({ device, assignedExtensions, provisionSettings, timezone, sipHost });
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${device.mac}.cfg"`);
        return res.send(cfg);
      }

      // --- FreePBX path (unchanged) ---
      const freepbxSettings = await AccountSettings.getFreepbxSettings(accountId);
      if (!freepbxSettings) {
        return res.status(400).json({ success: false, error: 'FreePBX settings not configured.' });
      }
      const provisionSettings = await AccountSettings.getProvisionSettings(accountId);

      if (device.type === 'ata' && device.make === 'Audiocodes') {
        const cfg = AudiocodesProvisionService.generateForDevice({ device, freepbxSettings, provisionSettings });
        const baseName = device.label && String(device.label).trim() ? String(device.label).trim().replace(/[/\\?*:"<>|]/g, '_') : 'nolabel';
        const filename = `${baseName}.ini`;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.send(cfg);
      }

      if (device.type === 'ata' && device.make === 'Adtran' && String(device.model || '').toLowerCase() === '924e') {
        const cfg = AdtranProvisionService.generateForDevice({ device, freepbxSettings, provisionSettings });
        const baseName = device.label && String(device.label).trim() ? String(device.label).trim().replace(/[/\\?*:"<>|]/g, '_') : 'nolabel';
        const filename = `${baseName}.txt`;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.send(cfg);
      }

      if (device.type === 'ata') {
        return res.status(400).json({ success: false, error: 'Config generation for this ATA make is not yet supported.' });
      }

      const assignments = await DeviceExtension.listByDevice(accountId, deviceId);
      const extensionMetaByNumber = await ExtensionDisplayNameService.listByAccount(accountId);

      const pbxList = await FreepbxGraphqlService.fetchAllExtensions(freepbxSettings);
      const pbxMap = new Map((pbxList?.extensions || []).map((e) => [String(e.extensionId), e]));

      const assignedExtensions = assignments
        .map((a) => {
          const e = pbxMap.get(String(a.extNumber));
          if (!e) return null;
          const meta = extensionMetaByNumber.get(String(a.extNumber));
          return {
            extNumber: String(a.extNumber),
            accountIndex: a.accountIndex,
            name: meta?.displayName || e.name,
            assignedUserName: meta?.assignedUserName || '',
            type: meta?.type || 'user',
            outboundCid: e.outboundCid || '',
            sipSecret: e.extPassword || '',
          };
        })
        .filter(Boolean);

      const timezone = await Site.resolveTimezone(accountId, device.siteId);

      const cfg = YealinkProvisionService.generateForDevice({
        device,
        assignedExtensions,
        freepbxSettings,
        provisionSettings,
        timezone,
      });

      const filename = `${device.mac}.cfg`;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(cfg);
    } catch (err) {
      next(err);
    }
  }
}

async function syncAtaExtensionsViaGraphql(freepbxSettings, extensions, accountId) {
  let created = 0;
  let updated = 0;
  const seenAt = new Date();

  const allResult = await FreepbxGraphqlService.fetchAllExtensions(freepbxSettings);
  const pbxMap = new Map((allResult?.extensions || []).map((e) => [String(e.extensionId), e]));

  const toCreate = [];
  const toUpdate = [];

  for (const ext of extensions) {
    const existing = pbxMap.get(ext.extensionId) || null;
    if (!existing) {
      toCreate.push(ext);
    } else {
      const nameToSend = ext.name || existing.name || ext.extensionId;
      const passwordToSend = ext.secret || existing.extPassword;
      const nameChanged = nameToSend !== existing.name;
      const passwordChanged = passwordToSend !== existing.extPassword;
      if (nameChanged || passwordChanged) {
        toUpdate.push({ ext, existing });
      }
    }
  }

  for (const ext of toCreate) {
    await FreepbxGraphqlService.addExtension(freepbxSettings, {
      extensionId: ext.extensionId,
      name: ext.name || ext.extensionId,
    });
  }

  if (toCreate.length > 0) {
    await FreepbxGraphqlService.applyConfig(freepbxSettings);
  }

  for (const ext of toCreate) {
    if (ext.secret) {
      await FreepbxGraphqlService.updateExtension(freepbxSettings, {
        extensionId: ext.extensionId,
        name: ext.name || ext.extensionId,
        extPassword: ext.secret,
      });
    }
    created++;
  }

  for (const { ext, existing } of toUpdate) {
    await FreepbxGraphqlService.updateExtension(freepbxSettings, {
      extensionId: ext.extensionId,
      name: ext.name || existing.name || ext.extensionId,
      extPassword: ext.secret || existing.extPassword,
    });
    updated++;
  }

  if (toCreate.length > 0 || toUpdate.length > 0) {
    await FreepbxGraphqlService.applyConfig(freepbxSettings);
  }

  for (const ext of extensions) {
    await Extension.upsertPbx(accountId, {
      extensionId: ext.extensionId,
      type: ext.type || 'room',
      name: ext.name,
      sipSecret: ext.secret,
      vmEnabled: ext.vmEnable ?? false,
    }, { seenAt });
  }

  logger.info({ created, updated, unchanged: extensions.length - created - toUpdate.length }, 'ATA extension sync summary');
  return { created, updated };
}

function extractAtaExtensionsForSync(ataPorts) {
  if (!Array.isArray(ataPorts)) return [];
  return ataPorts
    .filter((p) => p && String(p.ext_number || '').trim())
    .map((p) => ({
      extensionId: String(p.ext_number).trim(),
      type: String(p.type || 'room'),
      name: String(p.name || '').trim(),
      secret: String(p.password || ''),
      vmEnable: false,
    }))
    .filter((e) => e.name);
}

function normalizeAssignments({ assignments, assignedExtensions }) {
  if (Array.isArray(assignments)) {
    return assignments
      .map((a) => ({ extNumber: String(a?.extNumber || '').trim(), accountIndex: Number(a?.accountIndex) || 1 }))
      .filter((a) => a.extNumber && /^\d+$/.test(a.extNumber))
      .sort((a, b) => a.accountIndex - b.accountIndex);
  }
  if (Array.isArray(assignedExtensions)) {
    return assignedExtensions
      .map((x, i) => ({ extNumber: String(x || '').trim(), accountIndex: i + 1 }))
      .filter((a) => a.extNumber && /^\d+$/.test(a.extNumber));
  }
  return [];
}
