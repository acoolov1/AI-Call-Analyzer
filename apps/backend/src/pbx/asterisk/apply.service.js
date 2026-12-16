import { withSession } from './connection/ssh.client.js';
import { getVersionProfile } from './version-profiles/index.js';
import { AsteriskServer } from './servers/server.model.js';
import { AsteriskTenant } from './tenant/tenant.model.js';
import { AsteriskCos } from './routing/cos.model.js';
import { renderTenantConfig, renderSystemConfig, tenantDir } from './config-renderer.js';
import { voicemailContext } from './extensions/extension.generator.js';
import { isAsteriskDbConfigured } from './db.js';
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
 *   - rewrites the box-level files too (include chain + system trunks), so the shared
 *     config never depends on which tenants exist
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

// An #include that matches no file fails its whole config file, and Asterisk then drops
// everything in it, system trunks included. A box may have zero tenant folders ("t<code>"),
// so those use #tryinclude; the transports and system trunk files always exist, so a missing
// one is a real error. pjsip.inc must pull in transports.conf (from the server's SIP settings); without it
// every PJSIP transport (SIP/WSS) disappears on reload.
const TENANT_FILES = 'wisecall/t[0-9]*';
const INCLUDE_FILES = {
  'pjsip.inc': [
    '#include "wisecall/includes/transports.conf"',
    '#include "wisecall/_system/pjsip.trunks.conf"',
    `#tryinclude "${TENANT_FILES}/pjsip.auth.conf"`,
    `#tryinclude "${TENANT_FILES}/pjsip.aor.conf"`,
    `#tryinclude "${TENANT_FILES}/pjsip.endpoint.conf"`,
    `#tryinclude "${TENANT_FILES}/pjsip.trunks.conf"`,
  ],
  'extensions.inc': [
    '#include "wisecall/_system/extensions.trunks.conf"',
    `#tryinclude "${TENANT_FILES}/extensions.conf"`,
    `#tryinclude "${TENANT_FILES}/extensions.trunks.conf"`,
    `#tryinclude "${TENANT_FILES}/extensions.routing.conf"`,
    `#tryinclude "${TENANT_FILES}/extensions.inbound.conf"`,
    `#tryinclude "${TENANT_FILES}/extensions.ringgroups.conf"`,
    `#tryinclude "${TENANT_FILES}/extensions.voicemail.conf"`,
  ],
  'voicemail.inc': [`#tryinclude "${TENANT_FILES}/voicemail.conf"`],
};

const CONTACT_FAMILY = 'registrar/contact';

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

/** Files every apply writes, whatever else changes: the include chain and the system trunks. */
async function boxFiles(server, profile) {
  return [...includeFiles(profile), ...(await renderSystemConfig(server.id, profile))];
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

async function writeAndReload(session, profile, files) {
  await writeFiles(session, files, profile.paths.runUser);
  await ensureTree(session, profile);
  await reload(session);
}

async function asteriskCli(session, command) {
  return run(session, `asterisk -rx ${shellQuote(command)}`);
}

/**
 * Registrar contacts live in AstDB as registrar/contact/<aor>;@<hash> and outlive their AOR
 * until they expire, so they are deleted once the tenant's AORs are gone. Every tenant AOR
 * is named "<tenantIdTag>-...".
 */
async function removeTenantContacts(session, tenant) {
  const prefix = `/${CONTACT_FAMILY}/${tenant.tenantIdTag}-`;
  const { stdout } = await asteriskCli(session, `database show ${CONTACT_FAMILY}`);
  const keys = stdout
    .split('\n')
    .filter((line) => line.startsWith(prefix))
    .map((line) => line.slice(CONTACT_FAMILY.length + 2, line.indexOf(':')).trim());
  for (const key of keys) {
    await asteriskCli(session, `database del ${CONTACT_FAMILY} ${key}`);
  }
}

/**
 * Re-apply an account's phone config after an account-side change it depends on: sites and
 * members' sites decide each extension's site Main, and the primary site's Main is the account
 * default caller ID. Returns a warning when the apply fails; the change itself is kept.
 */
export async function applyAccountConfig(accountId) {
  if (!isAsteriskDbConfigured()) return null;
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  if (!tenant) return null;
  try {
    await applyTenantConfig(tenant.id);
    return null;
  } catch (error) {
    logger.error({ accountId, tenantId: tenant.id, error: error.message }, 'Account change apply failed');
    return `Saved, but updating the phone system failed: ${error.message}`;
  }
}

/** Re-render and apply every config file for one tenant. */
export async function applyTenantConfig(tenantId) {
  const tenant = await AsteriskTenant.getById(tenantId);
  if (!tenant) throw notFound('Tenant not found');

  return enqueue(tenant.serverId, async () => {
    const { server, profile } = await loadServer(tenant.serverId);
    // Every endpoint falls back to the default class, so its context must always exist.
    await AsteriskCos.ensureDefault(tenant.id);
    const files = [...(await boxFiles(server, profile)), ...(await renderTenantConfig(tenant, profile))];
    await withSession(server, (session) => writeAndReload(session, profile, files));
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
    const files = await boxFiles(server, profile);
    for (const id of new Set(tenantIds)) {
      const tenant = await AsteriskTenant.getById(id);
      if (tenant && tenant.serverId === serverId) files.push(...(await renderTenantConfig(tenant, profile)));
    }
    await withSession(server, (session) => writeAndReload(session, profile, files));
    logger.info({ serverId, tenants: tenantIds.length, files: files.length }, 'Applied system config');
  });
}

/**
 * Remove everything a tenant left on its server: its config folder (then reload, so its
 * endpoints, dialplan and voicemail context unload), its phones' registrations and its
 * voicemail messages.
 */
export async function removeTenantConfig(tenant) {
  if (!tenant.tenantIdTag) throw new Error('Tenant has no tag; refusing to remove its config folder');

  return enqueue(tenant.serverId, async () => {
    const { server, profile } = await loadServer(tenant.serverId);
    const files = await boxFiles(server, profile);
    const spool = `${profile.paths.voicemailSpool}/${voicemailContext(tenant)}`;
    await withSession(server, async (session) => {
      await run(session, `rm -rf ${shellQuote(tenantDir(profile, tenant))}`);
      await writeAndReload(session, profile, files);
      await removeTenantContacts(session, tenant);
      await run(session, `rm -rf ${shellQuote(spool)}`);
    });
    logger.info({ tenantId: tenant.id, serverId: server.id }, 'Removed tenant config');
  });
}
