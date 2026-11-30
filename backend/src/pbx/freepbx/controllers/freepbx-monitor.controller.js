import { FreepbxMonitorService } from '../services/freepbx-monitor.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { logger } from '../../../utils/logger.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { mergeSnapshot } from '../../../utils/health-snapshot.js';
import { requirePermission } from '../../../utils/require-permission.js';

function getTargetUserId(req) {
  const requestedUserId = req.query.userId;
  if (!requestedUserId) return req.user.id;
  if (!req.user.isAdmin) {
    throw new ForbiddenError("Only admins can access other users' settings");
  }
  return requestedUserId;
}

export class FreepbxMonitorController {

  static async getSystemInfo(req, res) {
    try {
      await requirePermission(req, 'pbx_system.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({
          ok: false,
          error: 'SSH credentials are required. Configure them in FreePBX Integration settings.',
        });
      }

      const data = await FreepbxMonitorService.getSystemInfo(settings);
      res.json({ ok: true, data });

      mergeSnapshot(accountId, { ssh_host: settings.ssh_host, ...data }).catch((err) => {
        logger.warn({ accountId, error: err.message }, 'Failed to update health snapshot from manual system info fetch');
      });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to fetch PBX system info');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async getFirewallInfo(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({
          ok: false,
          error: 'SSH credentials are required. Configure them in FreePBX Integration settings.',
        });
      }

      const data = await FreepbxMonitorService.getFirewallInfo(settings);
      res.json({ ok: true, data });

      mergeSnapshot(accountId, data).catch((err) => {
        logger.warn({ accountId, error: err.message }, 'Failed to update health snapshot from manual firewall info fetch');
      });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to fetch PBX firewall info');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async listNetworks(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      const data = await FreepbxMonitorService.listNetworks(settings);
      res.json({ ok: true, data });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to list firewall networks');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async addNetwork(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      const { network, zone, description } = req.body;
      if (!network || !zone) {
        return res.status(400).json({ ok: false, error: 'Network and zone are required.' });
      }
      await FreepbxMonitorService.addNetwork(settings, { network, zone, description });
      res.json({ ok: true });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to add firewall network');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async updateNetwork(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      const { network, zone, description } = req.body;
      if (!network || !zone) {
        return res.status(400).json({ ok: false, error: 'Network and zone are required.' });
      }
      await FreepbxMonitorService.updateNetwork(settings, { network, zone, description });
      res.json({ ok: true });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to update firewall network');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async getIntrusionDetection(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      const data = await FreepbxMonitorService.getIntrusionDetection(settings);
      res.json({ ok: true, data });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to get intrusion detection');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async updateIntrusionDetection(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      const { bantime, maxretry, findtime, whitelist } = req.body;
      await FreepbxMonitorService.updateIntrusionDetection(settings, { bantime, maxretry, findtime, whitelist });
      res.json({ ok: true });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to update intrusion detection');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async stopFail2ban(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      await FreepbxMonitorService.stopFail2ban(settings);
      res.json({ ok: true });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to stop fail2ban');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async restartFail2ban(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      await FreepbxMonitorService.restartFail2ban(settings);
      res.json({ ok: true });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to restart fail2ban');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async unbanIp(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      const { ip } = req.body;
      if (!ip) {
        return res.status(400).json({ ok: false, error: 'IP address is required.' });
      }
      await FreepbxMonitorService.unbanIp(settings, { ip });
      res.json({ ok: true });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to unban IP');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async removeNetwork(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      const { network } = req.body;
      if (!network) {
        return res.status(400).json({ ok: false, error: 'Network is required.' });
      }
      await FreepbxMonitorService.removeNetwork(settings, { network });
      res.json({ ok: true });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to remove firewall network');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async listFirewallServices(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      const data = await FreepbxMonitorService.listFirewallServices(settings);
      res.json({ ok: true, data });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to list firewall services');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

  static async updateFirewallServices(req, res) {
    try {
      await requirePermission(req, 'pbx_firewall.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      if (!settings?.ssh_host || !settings?.ssh_username) {
        return res.status(400).json({ ok: false, error: 'SSH credentials are required.' });
      }
      const { services } = req.body;
      if (!services || typeof services !== 'object') {
        return res.status(400).json({ ok: false, error: 'Services object is required.' });
      }
      await FreepbxMonitorService.updateFirewallServices(settings, services);
      res.json({ ok: true });
    } catch (err) {
      logger.error({ error: err.message, stack: err.stack }, 'Failed to update firewall services');
      res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
    }
  }

}
