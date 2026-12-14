import { ATA_SIP_TRANSPORTS, deviceTypePermissionKey, isAtaSipTransport, normalizeDeviceType } from '@wisecall/types/catalog';
import { Device, normalizeMac } from '../models/Device.js';
import { DeviceExtension } from '../models/DeviceExtension.js';
import { DeviceProvisionLog } from '../models/DeviceProvisionLog.js';
import { GlobalSettings } from '../models/GlobalSettings.js';
import { Site } from '../models/Site.js';
import { AsteriskTenant } from '../../pbx/asterisk/tenant/tenant.model.js';
import { ataPortsTransport, bindPhoneAssignmentsToAsterisk, syncAtaPortsToAsterisk, buildAsteriskAtaPorts, buildAsteriskYealinkAccounts } from '../../pbx/asterisk/devices/asterisk-device-link.service.js';
import { YealinkProvisionService } from '../services/yealink-provision.service.js';
import { AudiocodesProvisionService } from '../services/audiocodes-provision.service.js';
import { AdtranProvisionService } from '../services/adtran-provision.service.js';
import { BadRequestError, ForbiddenError } from '../../utils/errors.ts';
import { resolveTargetAccountId } from '../../utils/account-scope.ts';
import { logger } from '../../utils/logger.ts';
import { requirePermission } from '../../utils/require-permission.ts';
import { hasPermission } from '../../utils/require-permission.ts';

const MAC_REGEX = /^[0-9a-f]{12}$/i;

async function requireDeviceTypePermission(req, type, action) {
  const allowed = await hasPermission(req, deviceTypePermissionKey(type, action));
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

/** An ATA's transport from a request body: udp, tcp, '' (global default), or undefined to keep. */
function parseAtaTransport(value) {
  if (value === undefined) return undefined;
  if (value === '' || isAtaSipTransport(value)) return value;
  throw new BadRequestError(`ATA transport must be one of: ${ATA_SIP_TRANSPORTS.join(', ')} (or empty for the global default).`);
}

/** The account's active tenant, or a clean error when it isn't connected. */
async function resolveTenantOrThrow(accountId) {
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  if (!tenant) {
    throw new BadRequestError('This account is not connected to a tenant.');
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
        if (await hasPermission(req, deviceTypePermissionKey(device.type, 'view'))) {
          visibleDevices.push(device);
        }
      }
      const deviceIds = visibleDevices.map((d) => d.id);
      const [assignedByDevice, latestByDevice, tenant] = await Promise.all([
        DeviceExtension.listAssignedExtensionsByAccount(accountId),
        DeviceProvisionLog.findLatestByDeviceIds(deviceIds),
        AsteriskTenant.findActiveByAccountId(accountId),
      ]);

      const out = await Promise.all(visibleDevices.map(async (d) => {
        const assigned = assignedByDevice.get(d.id) || [];
        const last = latestByDevice.get(d.id) || null;
        return {
          ...d,
          ...(d.type === 'ata' ? { ataTransport: tenant ? await ataPortsTransport(tenant, d.ataPorts) : '' } : {}),
          assignedExtensions: assigned.map((a) => a.extNumber),
          assignments: assigned,
          lastProvision: last
            ? { status: last.status, remoteIp: last.remoteIp, createdAt: last.createdAt, extensions: last.extensions }
            : null,
        };
      }));

      return res.json({ success: true, data: { totalCount: out.length, devices: out } });
    } catch (err) {
      next(err);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'devices.edit');
      const { accountId, siteId: fallbackSiteId } = await resolveContext(req);

      const { type, make, label, mac, model, webLogin, siteId, sipDomain, autoDialPorts, webPassword, lineKeys, ataPorts, ataTransport, assignments, assignedExtensions } = req.body || {};
      const cleanedMac = normalizeMac(mac);
      if (!MAC_REGEX.test(cleanedMac)) {
        return res.status(400).json({ success: false, error: 'Invalid MAC address. Must be 12 hex characters.' });
      }

      const deviceType = type === 'ata' ? 'ata' : 'phone';
      await requireDeviceTypePermission(req, deviceType, 'edit');
      const resolvedSiteId = await resolveDeviceSiteId({ accountId, requestedSiteId: siteId, fallbackSiteId });

      const tenant = await resolveTenantOrThrow(accountId);
      const transport = parseAtaTransport(ataTransport);

      if (deviceType === 'ata' && Array.isArray(ataPorts) && ataPorts.length > 0) {
        try {
          const result = await syncAtaPortsToAsterisk({ tenant, ataPorts, transport });
          logger.info({ accountId, mac: cleanedMac, created: result.created }, 'ATA extensions synced before device create');
        } catch (err) {
          logger.error({ err: err?.message, accountId, mac: cleanedMac }, 'ATA extension sync failed');
          return res.status(400).json({ success: false, error: err?.message || 'Failed to sync extensions.' });
        }
      }

      const device = await Device.createForAccount(accountId, resolvedSiteId, { type: deviceType, make, label, mac: cleanedMac, model, webLogin, sipDomain, autoDialPorts, webPassword, lineKeys, ataPorts }, { userId: req.user?.id || null });

      if (deviceType === 'phone') {
        let normalizedAssignments = normalizeAssignments({ assignments, assignedExtensions });
        if (normalizedAssignments.length) {
          const bound = await bindPhoneAssignmentsToAsterisk({ tenant, accountId, deviceId: device.id, assignments: normalizedAssignments });
          normalizedAssignments = bound.assignments;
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

      const { type, make, label, mac, model, webLogin, siteId, sipDomain, autoDialPorts, webPassword, lineKeys, ataPorts, ataTransport, assignments, assignedExtensions } = req.body || {};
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

      const tenant = await resolveTenantOrThrow(accountId);
      const transport = parseAtaTransport(ataTransport);

      if (nextDeviceType === 'ata' && Array.isArray(ataPorts) && ataPorts.length > 0) {
        try {
          const result = await syncAtaPortsToAsterisk({ tenant, ataPorts, transport });
          logger.info({ accountId, deviceId, created: result.created }, 'ATA extensions synced before device update');
        } catch (err) {
          logger.error({ err: err?.message, accountId, deviceId }, 'ATA extension sync failed');
          return res.status(400).json({ success: false, error: err?.message || 'Failed to sync extensions.' });
        }
      }

      const device = await Device.updateForAccount(accountId, deviceId, { type, make, label, mac, model, webLogin, siteId: resolvedSiteId, sipDomain, autoDialPorts, webPassword, lineKeys, ataPorts });
      if (!device) {
        return res.status(404).json({ success: false, error: 'Device not found' });
      }

      if (device.type !== 'ata') {
        if (assignments !== undefined || assignedExtensions !== undefined) {
          let normalizedAssignments = normalizeAssignments({ assignments, assignedExtensions });
          if (normalizedAssignments.length) {
            const bound = await bindPhoneAssignmentsToAsterisk({ tenant, accountId, deviceId, assignments: normalizedAssignments });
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

      const tenant = await resolveTenantOrThrow(accountId);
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

      const assignments = await DeviceExtension.listByDevice(accountId, deviceId);
      const assignedExtensions = await buildAsteriskYealinkAccounts(tenant, assignments);
      const timezone = await Site.resolveTimezone(accountId, device.siteId);
      const cfg = YealinkProvisionService.generateForDevice({ device, assignedExtensions, provisionSettings, timezone, sipHost });
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${device.mac}.cfg"`);
      return res.send(cfg);
    } catch (err) {
      next(err);
    }
  }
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
