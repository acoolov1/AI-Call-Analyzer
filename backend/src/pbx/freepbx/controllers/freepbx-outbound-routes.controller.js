import { Client as SshClient } from 'ssh2';
import { FreePbxSshService } from '../services/freepbx-ssh.service.js';
import { FreepbxGraphqlService } from '../services/freepbx-graphql.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';

function sshExec(conn, command, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SSH command timed out')), timeoutMs);
    conn.exec(command, (err, stream) => {
      if (err) { clearTimeout(timer); return reject(err); }
      let stdout = '';
      let stderr = '';
      stream.on('data', (d) => { stdout += d.toString(); });
      stream.stderr.on('data', (d) => { stderr += d.toString(); });
      stream.on('close', (code) => {
        clearTimeout(timer);
        resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code });
      });
    });
  });
}

function sshConnect(settings) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    const config = FreePbxSshService.getSshConfig(settings);
    conn.on('ready', () => resolve(conn));
    conn.on('error', reject);
    conn.connect(config);
  });
}

function escapePhp(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function buildPhpPatterns(patterns) {
  const items = (patterns || []).map(p =>
    `["match_pattern_prefix" => '${escapePhp(p.prefix || '')}', "match_pattern_pass" => '${escapePhp(p.matchPattern || '')}', "match_cid" => '${escapePhp(p.callerIdMatch || '')}', "prepend_digits" => '${escapePhp(p.prepend || '')}']`
  );
  return `[${items.join(', ')}]`;
}

function buildPhpTrunks(trunks) {
  return `[${(trunks || []).map(t => Number(t)).join(', ')}]`;
}

function expandPatternsWithExtensions(patterns, allowedExtensions) {
  if (!allowedExtensions || allowedExtensions.length === 0) {
    return patterns;
  }
  const expanded = [];
  for (const p of patterns) {
    for (const ext of allowedExtensions) {
      expanded.push({ ...p, callerIdMatch: String(ext) });
    }
  }
  return expanded;
}

function collapsePatternsExtensions(rawPatterns) {
  const cidValues = new Set();
  for (const p of rawPatterns) {
    const cid = (p.match_cid || '').trim();
    if (cid) cidValues.add(cid);
  }

  const allowedExtensions = [...cidValues].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const seen = new Map();
  for (const p of rawPatterns) {
    const key = `${p.match_pattern_prefix || ''}|${p.match_pattern_pass || ''}|${p.prepend_digits || ''}`;
    if (!seen.has(key)) {
      seen.set(key, {
        prefix: p.match_pattern_prefix || '',
        matchPattern: p.match_pattern_pass || '',
        prepend: p.prepend_digits || '',
      });
    }
  }
  const patterns = [...seen.values()];

  return { patterns, allowedExtensions };
}

async function phpExec(conn, phpCode) {
  const escaped = phpCode.replace(/"/g, '\\"');
  const result = await sshExec(conn, `php -r "require '/etc/freepbx.conf'; ${escaped}"`, 30000);
  if (result.code !== 0) {
    const errMsg = result.stderr || result.stdout || 'PHP execution failed';
    throw new Error(errMsg);
  }
  return result.stdout;
}

export class FreepbxOutboundRoutesController {
  static async list(req, res, next) {
    try {
      await requirePermission(req, 'outbound_routes.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$r = new FreePBX\\\\modules\\\\Core\\\\Components\\\\Outboundrouting();
          \\$routes = \\$r->listAll();
          \\$out = [];
          foreach (\\$routes as \\$route) {
            \\$id = \\$route['route_id'];
            \\$patterns = \\$r->getRoutePatternsById(\\$id);
            \\$trunks = \\$r->getRouteTrunksById(\\$id);
            \\$route['patterns'] = \\$patterns;
            \\$route['trunks'] = \\$trunks;
            \\$out[] = \\$route;
          }
          echo json_encode(\\$out);
        `;
        const raw = await phpExec(conn, php);
        let routes = [];
        try { routes = JSON.parse(raw); } catch {
          logger.warn({ raw }, 'Failed to parse outbound routes JSON');
        }

        const mapped = routes.map(r => {
          const { patterns, allowedExtensions } = collapsePatternsExtensions(r.patterns || []);
          return {
            routeId: String(r.route_id),
            name: r.name || '',
            outcid: r.outcid || '',
            outcidMode: r.outcid_mode || '',
            password: r.password || '',
            emergencyRoute: r.emergency_route === 'YES',
            intracompanyRoute: r.intracompany_route === 'YES',
            mohclass: r.mohclass || 'default',
            seq: r.seq,
            patterns,
            trunks: (r.trunks || []).map(Number),
            allowedExtensions,
          };
        });

        res.json({ data: { routes: mapped } });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async get(req, res, next) {
    try {
      await requirePermission(req, 'outbound_routes.view');
      const accountId = await resolveTargetAccountId(req);
      const { routeId } = req.params;
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$r = new FreePBX\\\\modules\\\\Core\\\\Components\\\\Outboundrouting();
          \\$route = \\$r->get(${Number(routeId)});
          \\$route['patterns'] = \\$r->getRoutePatternsById(${Number(routeId)});
          \\$route['trunks'] = \\$r->getRouteTrunksById(${Number(routeId)});
          echo json_encode(\\$route);
        `;
        const raw = await phpExec(conn, php);
        let route;
        try { route = JSON.parse(raw); } catch {
          return res.status(404).json({ success: false, error: 'Route not found.' });
        }

        const { patterns, allowedExtensions } = collapsePatternsExtensions(route.patterns || []);
        res.json({
          data: {
            routeId: String(route.route_id),
            name: route.name || '',
            outcid: route.outcid || '',
            outcidMode: route.outcid_mode || '',
            password: route.password || '',
            emergencyRoute: route.emergency_route === 'YES',
            intracompanyRoute: route.intracompany_route === 'YES',
            mohclass: route.mohclass || 'default',
            seq: route.seq,
            patterns,
            trunks: (route.trunks || []).map(Number),
            allowedExtensions,
          },
        });
      } finally {
        conn.end();
      }
    } catch (error) {
      next(error);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'outbound_routes.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const {
        name, outcid, outcidMode, password,
        emergencyRoute, intracompanyRoute, mohclass,
        patterns, trunks, allowedExtensions,
      } = req.body;

      if (!name) {
        return res.status(400).json({ success: false, error: 'Route name is required.' });
      }

      const finalPatterns = expandPatternsWithExtensions(patterns || [], allowedExtensions);
      const phpPatterns = buildPhpPatterns(finalPatterns);
      const phpTrunks = buildPhpTrunks(trunks);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$r = new FreePBX\\\\modules\\\\Core\\\\Components\\\\Outboundrouting();
          \\$result = \\$r->add(
            '${escapePhp(name)}',
            '${escapePhp(outcid || '')}',
            '${escapePhp(outcidMode || '')}',
            '${escapePhp(password || '')}',
            '${emergencyRoute ? 'YES' : ''}',
            '${intracompanyRoute ? 'YES' : ''}',
            '${escapePhp(mohclass || 'default')}',
            null,
            ${phpPatterns},
            ${phpTrunks},
            'new'
          );
          echo json_encode(['route_id' => \\$result]);
        `;
        const raw = await phpExec(conn, php);
        let result;
        try { result = JSON.parse(raw); } catch {
          throw new Error('Failed to parse create response');
        }

        res.json({ data: { success: true, routeId: String(result.route_id) } });
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ error: reloadErr.message }, 'Outbound route created but config reload failed');
      }
    } catch (error) {
      next(error);
    }
  }

  static async update(req, res, next) {
    try {
      await requirePermission(req, 'outbound_routes.edit');
      const accountId = await resolveTargetAccountId(req);
      const { routeId } = req.params;
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const {
        name, outcid, outcidMode, password,
        emergencyRoute, intracompanyRoute, mohclass,
        patterns, trunks, allowedExtensions,
      } = req.body;

      if (!name) {
        return res.status(400).json({ success: false, error: 'Route name is required.' });
      }

      const finalPatterns = expandPatternsWithExtensions(patterns || [], allowedExtensions);
      const phpPatterns = buildPhpPatterns(finalPatterns);
      const phpTrunks = buildPhpTrunks(trunks);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$r = new FreePBX\\\\modules\\\\Core\\\\Components\\\\Outboundrouting();
          \\$r->editById(
            ${Number(routeId)},
            '${escapePhp(name)}',
            '${escapePhp(outcid || '')}',
            '${escapePhp(outcidMode || '')}',
            '${escapePhp(password || '')}',
            '${emergencyRoute ? 'YES' : ''}',
            '${intracompanyRoute ? 'YES' : ''}',
            '${escapePhp(mohclass || 'default')}',
            null,
            ${phpPatterns},
            ${phpTrunks}
          );
          echo json_encode(['ok' => true]);
        `;
        await phpExec(conn, php);
        res.json({ data: { success: true, routeId } });
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ routeId, error: reloadErr.message }, 'Outbound route updated but config reload failed');
      }
    } catch (error) {
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'outbound_routes.delete');
      const accountId = await resolveTargetAccountId(req);
      const { routeId } = req.params;
      const settings = await AccountSettings.getFreepbxSettings(accountId);

      const conn = await sshConnect(settings);
      try {
        const php = `
          \\$r = new FreePBX\\\\modules\\\\Core\\\\Components\\\\Outboundrouting();
          \\$r->deleteById(${Number(routeId)});
          echo json_encode(['ok' => true]);
        `;
        await phpExec(conn, php);
      } finally {
        conn.end();
      }

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ routeId, error: reloadErr.message }, 'Outbound route deleted but config reload failed');
      }

      res.json({ data: { success: true, deletedId: routeId } });
    } catch (error) {
      next(error);
    }
  }
}
