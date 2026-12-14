import { isExtensionType } from '@wisecall/types/catalog';
import { query } from '../../../config/database.ts';
import { generateStrongPassword } from '../../../utils/crypto.ts';
import { AsteriskExtension } from '../extensions/extension.model.js';
import { AsteriskNumber } from '../numbers/number.model.js';
import { assertDialNumberFree } from '../ring-groups/ring-group.service.js';
import { callerIdResolver } from '../numbers/caller-id.js';
import { sipDigits } from '../numbers/phone-number.js';
import { Site } from '../../../core/models/Site.js';
import { applyTenantConfig } from '../apply.service.js';
import { logger } from '../../../utils/logger.ts';

/**
 * Links hardware devices (core app DB) to Asterisk PJSIP devices (wisecall_asterisk DB).
 *
 * Two entry points:
 *  - resolveAsteriskDeviceForPhoneSlot: for a Yealink line-key/account slot, returns the
 *    sip_username the physical phone should register as. The FIRST phone on an extension
 *    reuses the extension's PRIMARY device; additional phones on the SAME extension get a
 *    dedicated "<base>-N" device minted on the fly.
 *  - syncAtaPortsToAsterisk: create-or-link an extension (+ primary device) for each ATA
 *    port in ONE transaction, set the ATA's transport on the port devices, then a SINGLE
 *    applyTenantConfig (one reload).
 *
 * Both only trigger an Asterisk reload when they actually change config on the box
 * (minting a new device / creating a new extension); binding to something that already
 * exists is a pure DB-side link and skips the reload (the "don't touch Asterisk" rule).
 */

const EXT_NUMBER_RE = /^\d{3,6}$/;

function normalizeExtensionType(type) {
  return isExtensionType(type) ? type : 'room';
}

/**
 * Next numbered device username for an extension (VitalPBX style): base is "<tag>-<ext>",
 * extra devices are "<tag>-<ext>-1", "-2", ... Scans existing devices for the next index.
 * (Mirrors the helper in extensions.controller so the two stay consistent.)
 */
function nextDeviceUsername(baseUsername, devices) {
  const esc = baseUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${esc}-(\\d+)$`);
  let max = 0;
  for (const d of devices || []) {
    const m = re.exec(d.sipUsername);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${baseUsername}-${max + 1}`;
}

/** sip_usernames already claimed by OTHER hardware devices for this account + extension. */
async function claimedUsernamesForExtension(accountId, extNumber, excludeDeviceId) {
  const res = await query(
    `SELECT DISTINCT asterisk_device_username
       FROM device_extensions
      WHERE account_id = $1 AND ext_number = $2
        AND asterisk_device_username IS NOT NULL
        AND ($3::uuid IS NULL OR device_id <> $3::uuid)`,
    [accountId, String(extNumber), excludeDeviceId || null]
  );
  return new Set(res.rows.map((r) => r.asterisk_device_username).filter(Boolean));
}

/** The username THIS device previously bound to for this extension (for idempotent re-saves). */
async function priorUsernameForDevice(accountId, deviceId, extNumber) {
  if (!deviceId) return null;
  const res = await query(
    `SELECT asterisk_device_username
       FROM device_extensions
      WHERE account_id = $1 AND device_id = $2 AND ext_number = $3
      LIMIT 1`,
    [accountId, String(deviceId), String(extNumber)]
  );
  return res.rows.length ? (res.rows[0].asterisk_device_username || null) : null;
}

/**
 * Resolve (and create when needed) the Asterisk device a physical phone slot registers as.
 * @returns {{ username: string|null, created: boolean }}
 *   username is null when the extension does not exist in the tenant (nothing to bind).
 */
export async function resolveAsteriskDeviceForPhoneSlot({ tenant, accountId, deviceId, extNumber, usedInBatch }) {
  const used = usedInBatch instanceof Set ? usedInBatch : new Set();
  const ext = await AsteriskExtension.getByTenantAndExtension(tenant.id, extNumber);
  if (!ext || !ext.device) return { username: null, created: false };

  // Canonical base "<tag>-<ext>" — the primary device the first phone reuses and the stem
  // new dedicated devices are numbered off ("<base>-1", "-2", …). Derived deterministically,
  // not from whichever device is picked as primary, so names can never nest ("-1-1").
  const primary = `${tenant.tenantIdTag}-${extNumber}`;
  const existingUsernames = new Set((ext.devices || []).map((d) => d.sipUsername));

  // Idempotent re-save: if this device already pointed at a still-existing Asterisk device
  // for this extension, keep that binding (no new device, no reload).
  const prior = await priorUsernameForDevice(accountId, deviceId, extNumber);
  if (prior && existingUsernames.has(prior) && !used.has(prior)) {
    used.add(prior);
    return { username: prior, created: false };
  }

  const claimed = await claimedUsernamesForExtension(accountId, extNumber, deviceId);
  for (const u of used) claimed.add(u);

  // First phone on this extension -> reuse the primary device (no reload).
  if (!claimed.has(primary)) {
    used.add(primary);
    return { username: primary, created: false };
  }

  // Additional phone on the same extension -> mint a dedicated "<base>-N" device.
  const mint = nextDeviceUsername(primary, ext.devices);
  await AsteriskExtension.addDevice({
    tenantId: tenant.id,
    extensionId: ext.id,
    sipUsername: mint,
    sipSecret: generateStrongPassword(28),
    webrtc: false,
    transport: ext.device.transport,
    codecs: ext.device.codecs,
    maxContacts: 1,
    label: 'Hardware phone',
    ring: true,
  });
  used.add(mint);
  logger.info({ tenantId: tenant.id, extNumber, sipUsername: mint }, 'Minted dedicated Asterisk device for hardware phone');
  return { username: mint, created: true };
}

/**
 * Resolve Asterisk device bindings for a whole hardware phone's assignment list.
 * Mutates nothing; returns a new assignments array carrying asteriskDeviceUsername plus a
 * flag indicating whether any new device was minted (so the caller knows to reload).
 */
export async function bindPhoneAssignmentsToAsterisk({ tenant, accountId, deviceId, assignments }) {
  const usedInBatch = new Set();
  const out = [];
  let createdAny = false;
  for (const a of assignments) {
    const { username, created } = await resolveAsteriskDeviceForPhoneSlot({
      tenant, accountId, deviceId, extNumber: a.extNumber, usedInBatch,
    });
    createdAny = createdAny || created;
    out.push({ ...a, asteriskDeviceUsername: username });
  }
  if (createdAny) await applyTenantConfig(tenant.id);
  return { assignments: out, createdAny };
}

/** The Asterisk device each populated ATA port registers as: its extension's primary "<tag>-<ext>". */
function ataPortUsernames(tenant, ataPorts) {
  return (Array.isArray(ataPorts) ? ataPorts : [])
    .map((p) => String(p?.ext_number || '').trim())
    .filter((ext) => EXT_NUMBER_RE.test(ext))
    .map((ext) => `${tenant.tenantIdTag}-${ext}`);
}

/**
 * Create-or-link an Asterisk extension (+ primary device) for each populated ATA port.
 * New extensions are created in ONE transaction. An ATA registers all its ports one way, so
 * `transport` ('' = Auto) is set on every port device; undefined leaves them as they are.
 * Existing extensions otherwise stay untouched (their secret stays the source of truth).
 * A SINGLE applyTenantConfig runs, and only when something changed.
 * @returns {{ created: number, transportChanged: number }}
 */
export async function syncAtaPortsToAsterisk({ tenant, ataPorts, transport }) {
  const ports = (Array.isArray(ataPorts) ? ataPorts : [])
    .map((p) => ({
      extension: String(p?.ext_number || '').trim(),
      type: normalizeExtensionType(p?.type),
      name: String(p?.name || '').trim(),
      password: String(p?.password || ''),
    }))
    .filter((p) => EXT_NUMBER_RE.test(p.extension) && p.name);

  // De-dupe by extension (a number should only yield one extension).
  const byExt = new Map();
  for (const p of ports) if (!byExt.has(p.extension)) byExt.set(p.extension, p);

  const toCreate = [];
  for (const p of byExt.values()) {
    if (await AsteriskExtension.existsInTenant(tenant.id, p.extension)) continue; // link-only
    await assertDialNumberFree(tenant.id, p.extension);
    toCreate.push({
      tenantId: tenant.id,
      extension: p.extension,
      type: p.type,
      displayName: p.name,
      voicemailEnabled: false,
      voicemailPin: null,
      cosId: null,
      sipUsername: `${tenant.tenantIdTag}-${p.extension}`,
      // ATA modal's generated port password seeds the Asterisk secret on create; if blank
      // or too short we generate a strong one. On link-to-existing we never overwrite.
      sipSecret: p.password && p.password.length >= 10 ? p.password : generateStrongPassword(28),
      webrtc: false,
      transport: transport || null,
      label: 'ATA port',
    });
  }

  if (toCreate.length > 0) await AsteriskExtension.createManyWithPrimaryDevices(toCreate);
  const transportChanged = transport === undefined
    ? 0
    : await AsteriskExtension.setTransportByUsernames(tenant.id, ataPortUsernames(tenant, ataPorts), transport);

  if (toCreate.length > 0 || transportChanged > 0) {
    await applyTenantConfig(tenant.id);
    logger.info({ tenantId: tenant.id, created: toCreate.length, transportChanged }, 'ATA ports synced to Asterisk (single reload)');
  }
  return { created: toCreate.length, transportChanged };
}

/**
 * The transport an ATA's port devices share: 'udp' | 'tcp' | 'tls', '' for Auto (also when no
 * port is in use), or 'mixed' when they differ.
 */
export async function ataPortsTransport(tenant, ataPorts) {
  const usernames = ataPortUsernames(tenant, ataPorts);
  if (!usernames.length) return '';
  const transports = await AsteriskExtension.transportsByUsernames(tenant.id, usernames);
  const distinct = new Set([...transports.values()].map((t) => t || ''));
  return distinct.size > 1 ? 'mixed' : [...distinct][0] ?? '';
}

/**
 * Enrich ATA ports with the Asterisk device identity, secret and transport for config generation.
 * Each port maps to its extension's PRIMARY device "<tag>-<ext>"; the secret is pulled
 * from the Asterisk DB (source of truth). Ports whose extension is missing keep their raw
 * values so the generator still emits a (non-registering) stub.
 */
export async function buildAsteriskAtaPorts(tenant, ataPorts) {
  const out = [];
  for (const p of (Array.isArray(ataPorts) ? ataPorts : [])) {
    const ext = String(p?.ext_number || '').trim();
    if (!ext) { out.push(p); continue; }
    const username = `${tenant.tenantIdTag}-${ext}`;
    const dev = await AsteriskExtension.getDeviceByUsername(tenant.id, username, { internal: true });
    out.push({ ...p, authId: username, password: dev?.sipSecret || String(p?.password || ''), transport: dev?.transport || null });
  }
  return out;
}

/**
 * Build Yealink account rows for a hardware phone bound to Asterisk. Each assignment
 * resolves to its linked Asterisk device (sip_username, decrypted secret, transport). authId
 * carries the full Asterisk username so the phone registers correctly; the label stays the
 * bare ext.
 */
export async function buildAsteriskYealinkAccounts(tenant, assignments) {
  const [numbers, primarySite] = await Promise.all([
    AsteriskNumber.listByTenant(tenant.id),
    Site.findPrimaryByAccountId(tenant.accountId),
  ]);
  const callerIds = callerIdResolver(numbers, primarySite?.id);
  const out = [];
  for (const a of (assignments || [])) {
    const username = a.asteriskDeviceUsername || `${tenant.tenantIdTag}-${a.extNumber}`;
    const [dev, ext] = await Promise.all([
      AsteriskExtension.getDeviceByUsername(tenant.id, username, { internal: true }),
      AsteriskExtension.getByTenantAndExtension(tenant.id, a.extNumber),
    ]);
    if (!dev || !ext) continue;
    const callerId = callerIds.extensionNumber(ext) || callerIds.siteMain(ext);
    out.push({
      extNumber: String(a.extNumber),
      accountIndex: a.accountIndex,
      name: ext.displayName || '',
      assignedUserName: '',
      type: ext.type || 'user',
      outboundCid: callerId ? sipDigits(callerId.number) : '',
      sipSecret: dev.sipSecret || '',
      authId: username,
      transport: dev.transport || null,
    });
  }
  return out;
}
