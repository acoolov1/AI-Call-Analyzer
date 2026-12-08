import { withSession } from './connection/ssh.client.js';
import { getVersionProfile } from './version-profiles/index.js';
import { AsteriskServer } from './servers/server.model.js';
import { AsteriskTenant } from './tenant/tenant.model.js';
import { AsteriskCos } from './routing/cos.model.js';
import { renderTenantConfig, renderSystemConfig, tenantDir } from './config-renderer.js';
import { logger } from '../../utils/logger.ts';

/**
 * "Apply config" layer: the only code that writes Asterisk config to a server and reloads it
 * (akin to a VitalPBX apply). The DB is the source of truth; every apply re-renders the
 * affected config in full, so whatever was saved last is what lands on the box.
 *
 * Each apply:
 *   - waits its turn: applies to the same server run one at a time, in order
 *   - uses one SSH connection for every upload, command and reload
 *   - writes each file to a temp name and renames it into place, so Asterisk never reads
 *     a half-written file
 *   - keeps the tree readable only by Asterisk (dirs 750, files 640), since files hold SIP
 *     and trunk credentials
 *   - checks each reload's output and throws if Asterisk is down or a reload fails
 */

const DIR_MODE = '750';
const FILE_MODE = 0o640;
const TMP_SUFFIX = '.wisecall-tmp';

// Asterisk's success line for each reload. `asterisk -rx` exits 0 even when a command
// fails, so the output is the only reliable signal.
const RELOADS = [
  { command: 'dialplan reload', success: 'Dialplan reloaded.' },
  { command: 'pjsip reload', success: "Module 'res_pjsip.so' reloaded successfully." },
  { command: 'voicemail reload', success: 'Reloading voicemail configuration' },
];

// pjsip.inc must also pull in the shared transports.conf written by bootstrap.sh; without it
// every PJSIP transport (SIP/WSS) disappears on reload.
const INCLUDE_FILES = {
  'pjsip.inc': [
    '#include "wisecall/includes/transports.conf"',
    '#include "wisecall/*/pjsip.auth.conf"',
    '#include "wisecall/*/pjsip.aor.conf"',
    '#include "wisecall/*/pjsip.endpoint.conf"',
    '#include "wisecall/*/pjsip.trunks.conf"',
  ],
  'extensions.inc': [
    '#include "wisecall/*/extensions.conf"',
    '#include "wisecall/*/extensions.trunks.conf"',
    '#include "wisecall/*/extensions.routing.conf"',
    '#include "wisecall/*/extensions.inbound.conf"',
  ],
  'voicemail.inc': ['#include "wisecall/*/voicemail.conf"'],
};

// Stock config file -> the one line that pulls in our include tree.
const STOCK_INCLUDES = {
  'pjsip.conf': '#include "wisecall/includes/pjsip.inc"',
  'extensions.conf': '#include "wisecall/includes/extensions.inc"',
  'voicemail.conf': '#include "wisecall/includes/voicemail.inc"',
};

const serverQueues = new Map();

/** Run `task` after every earlier apply for the same server has settled. */
function enqueue(serverId, task) {
  const previous = serverQueues.get(serverId) || Promise.resolve();
  const run = previous.then(task);
  const settled = run.catch(() => {});
  serverQueues.set(serverId, settled);
  settled.then(() => {
    if (serverQueues.get(serverId) === settled) serverQueues.delete(serverId);
  });
  return run;
}

function notFound(message) {
  const err = new Error(message);
  err.code = 'NOT_FOUND';
  return err;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

async function run(session, command) {
  const result = await session.exec(command);
  if (result.code !== 0) {
    throw new Error(`Remote command failed: ${result.stderr || result.stdout || `exit ${result.code}`}`);
  }
  return result;
}

async function loadServer(serverId) {
  const server = await AsteriskServer.getByIdWithSecrets(serverId);
  if (!server) throw notFound('Asterisk server not found');
  return { server, profile: getVersionProfile(server.asterisk_version || server.target_version) };
}

function includeFiles(profile) {
  const dir = `${profile.paths.wisecallRoot}/includes`;
  return Object.entries(INCLUDE_FILES).map(([name, lines]) => ({
    path: `${dir}/${name}`,
    content: `; Managed by wisecall.\n${lines.join('\n')}\n`,
  }));
}

/** Upload every file under a temp name, then swap them all into place. */
async function writeFiles(session, files, owner) {
  const dirs = [...new Set(files.map((f) => f.path.slice(0, f.path.lastIndexOf('/'))))].map(shellQuote).join(' ');
  await run(session, `mkdir -p ${dirs} && chown ${owner}:${owner} ${dirs} && chmod ${DIR_MODE} ${dirs}`);

  for (const file of files) {
    await session.writeFile(`${file.path}${TMP_SUFFIX}`, file.content, FILE_MODE);
  }
  const temps = files.map((f) => shellQuote(`${f.path}${TMP_SUFFIX}`)).join(' ');
  const swaps = files.map((f) => `mv -f ${shellQuote(`${f.path}${TMP_SUFFIX}`)} ${shellQuote(f.path)}`).join(' && ');
  await run(session, `chown ${owner}:${owner} ${temps} && chmod 640 ${temps} && ${swaps}`);
}

/**
 * Make sure the stock configs include our tree, and that everything under it belongs to
 * Asterisk with the right modes (also corrects files written before modes were enforced).
 */
async function ensureTree(session, profile) {
  const { etc, wisecallRoot, runUser } = profile.paths;
  const root = shellQuote(wisecallRoot);
  const stockLines = Object.entries(STOCK_INCLUDES).map(([name, line]) => {
    const file = shellQuote(`${etc}/${name}`);
    return `{ grep -qF ${shellQuote(line)} ${file} || printf '\\n%s\\n' ${shellQuote(line)} >> ${file}; }`;
  });
  await run(session, [
    ...stockLines,
    `chown -R ${runUser}:${runUser} ${root}`,
    `find ${root} -type d ! -perm ${DIR_MODE} -exec chmod ${DIR_MODE} {} +`,
    `find ${root} -type f ! -perm 640 -exec chmod 640 {} +`,
  ].join(' && '));
}

async function reload(session) {
  for (const { command, success } of RELOADS) {
    const result = await session.exec(`asterisk -rx ${shellQuote(command)}`);
    if (result.code !== 0 || !result.stdout.includes(success)) {
      const detail = (result.stderr || result.stdout || 'no response').split('\n')[0];
      throw new Error(`Asterisk ${command} failed: ${detail}`);
    }
  }
}

async function pushAndReload(server, profile, files) {
  await withSession(server, async (session) => {
    await writeFiles(session, [...includeFiles(profile), ...files], profile.paths.runUser);
    await ensureTree(session, profile);
    await reload(session);
  });
}

/** Re-render and apply every config file for one tenant. */
export async function applyTenantConfig(tenantId) {
  const tenant = await AsteriskTenant.getById(tenantId);
  if (!tenant) throw notFound('Tenant not found');

  return enqueue(tenant.serverId, async () => {
    const { server, profile } = await loadServer(tenant.serverId);
    // Every endpoint falls back to the default class, so its context must always exist.
    await AsteriskCos.ensureDefault(tenant.id);
    const files = await renderTenantConfig(tenant, profile);
    await pushAndReload(server, profile, files);
    logger.info({ tenantId, serverId: server.id, files: files.length }, 'Applied tenant config');
  });
}

/**
 * Apply a server's system trunks plus the tenants whose routes dial them, in one reload.
 * Pass `tenantIds` when a system trunk is renamed or removed so those routes follow.
 */
export async function applySystemConfig(serverId, { tenantIds = [] } = {}) {
  return enqueue(serverId, async () => {
    const { server, profile } = await loadServer(serverId);
    const files = await renderSystemConfig(serverId, profile);
    for (const id of new Set(tenantIds)) {
      const tenant = await AsteriskTenant.getById(id);
      if (tenant && tenant.serverId === serverId) files.push(...(await renderTenantConfig(tenant, profile)));
    }
    await pushAndReload(server, profile, files);
    logger.info({ serverId, tenants: tenantIds.length, files: files.length }, 'Applied system config');
  });
}

/** Remove a tenant's config folder from its server and reload. */
export async function removeTenantConfig(tenant) {
  if (!tenant.tenantIdTag) throw new Error('Tenant has no tag; refusing to remove its config folder');

  return enqueue(tenant.serverId, async () => {
    const { server, profile } = await loadServer(tenant.serverId);
    await withSession(server, async (session) => {
      await run(session, `rm -rf ${shellQuote(tenantDir(profile, tenant))}`);
      await reload(session);
    });
    logger.info({ tenantId: tenant.id, serverId: server.id }, 'Removed tenant config');
  });
}
