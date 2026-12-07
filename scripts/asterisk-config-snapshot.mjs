#!/usr/bin/env node
// Render every tenant's (and every server's system) Asterisk config exactly as the apply
// services would, WITHOUT pushing to Asterisk or writing to the database, and compare it to a
// saved baseline. Used as a regression check around framework upgrades and refactors.
//
//   node scripts/asterisk-config-snapshot.mjs --save   # record the baseline
//   node scripts/asterisk-config-snapshot.mjs          # compare against the baseline
//
// Rendered files contain SIP secrets, so they are written outside the repo to a 0700 folder
// (default ~/.wisecall-snapshots, override with WISECALL_SNAPSHOT_DIR).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND = path.join(ROOT, 'apps/backend');
const OUT_DIR = process.env.WISECALL_SNAPSHOT_DIR || path.join(os.homedir(), '.wisecall-snapshots');
const save = process.argv.includes('--save');

process.chdir(BACKEND);
const src = (p) => import(path.join(BACKEND, 'src', p));

const { AsteriskTenant } = await src('pbx/asterisk/tenant/tenant.model.js');
const { AsteriskServer } = await src('pbx/asterisk/servers/server.model.js');
const { AsteriskExtension } = await src('pbx/asterisk/extensions/extension.model.js');
const { AsteriskCos } = await src('pbx/asterisk/routing/cos.model.js');
const { AsteriskTrunk } = await src('pbx/asterisk/trunks/trunk.model.js');
const { TenantTrunkAccess } = await src('pbx/asterisk/trunks/trunk-access.model.js');
const { AsteriskOutboundRoute } = await src('pbx/asterisk/routing/outbound-route.model.js');
const { AsteriskInboundRoute } = await src('pbx/asterisk/routing/inbound-route.model.js');
const { generateTenantExtensionFiles } = await src('pbx/asterisk/extensions/extension.generator.js');
const { generateTrunkFiles, trunkObjectName, tenantOwner, systemOwner } = await src('pbx/asterisk/trunks/trunk.generator.js');
const { generateRoutingFiles } = await src('pbx/asterisk/routing/route.generator.js');
const { tenantDir, systemDir } = await src('pbx/asterisk/apply.service.js');
const { getVersionProfile } = await src('pbx/asterisk/version-profiles/index.js');
const { closeAsteriskPool } = await src('pbx/asterisk/db.js');
const { getPool } = await src('config/database.ts');

async function renderTenant(tenant, profile) {
  const dir = tenantDir(profile, tenant);

  const exts = await AsteriskExtension.listByTenantWithSecrets(tenant.id);
  const classes = await AsteriskCos.listByTenant(tenant.id);
  const slugById = new Map(classes.map((c) => [c.id, c.slug]));
  const defaultSlug = (classes.find((c) => c.isDefault) || {}).slug || 'default';
  for (const e of exts) e.cosSlug = (e.cosId && slugById.get(e.cosId)) || defaultSlug;

  const trunks = await AsteriskTrunk.listByTenantWithSecrets(tenant.id);

  const trunkNames = new Map();
  for (const t of await AsteriskTrunk.listByTenant(tenant.id)) trunkNames.set(t.id, trunkObjectName(tenantOwner(tenant), t));
  const connected = await AsteriskTrunk.listSystemByIds(await TenantTrunkAccess.listTrunkIds(tenant.id));
  for (const t of connected) trunkNames.set(t.id, trunkObjectName(systemOwner(), t));

  const [routesRaw, inbound] = await Promise.all([
    AsteriskOutboundRoute.listByTenant(tenant.id),
    AsteriskInboundRoute.listByTenant(tenant.id),
  ]);
  const routes = routesRaw.map((r) => ({
    ...r,
    trunkObjects: (r.trunkIds || []).map((id) => trunkNames.get(id)).filter(Boolean),
  }));

  return [
    ...generateTenantExtensionFiles(tenant, exts, dir),
    ...generateTrunkFiles(tenantOwner(tenant), trunks, dir),
    ...generateRoutingFiles(tenant, { routes, classes, inbound }, dir),
  ];
}

const files = [];
for (const s of await AsteriskServer.list()) {
  const server = await AsteriskServer.getByIdWithSecrets(s.id);
  const profile = getVersionProfile(server.asterisk_version || server.target_version);
  files.push(...generateTrunkFiles(systemOwner(), await AsteriskTrunk.listBySystemWithSecrets(s.id), systemDir(profile))
    .map((f) => ({ ...f, key: `${s.id}:${f.path}` })));
  for (const tenant of await AsteriskTenant.listByServer(s.id)) {
    files.push(...(await renderTenant(tenant, profile)).map((f) => ({ ...f, key: `${s.id}:${f.path}` })));
  }
}

await closeAsteriskPool();
await getPool().end();

const hashes = Object.fromEntries(
  files.sort((a, b) => a.key.localeCompare(b.key)).map((f) => [f.key, createHash('sha256').update(f.content).digest('hex')])
);

fs.mkdirSync(OUT_DIR, { recursive: true, mode: 0o700 });
const runDir = path.join(OUT_DIR, save ? 'baseline' : 'latest');
fs.rmSync(runDir, { recursive: true, force: true });
for (const f of files) {
  const target = path.join(runDir, f.key.replace(/[:/]/g, '_'));
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.writeFileSync(target, f.content, { mode: 0o600 });
}
fs.writeFileSync(path.join(runDir, 'hashes.json'), JSON.stringify(hashes, null, 2), { mode: 0o600 });

if (save) {
  console.log(`Baseline saved: ${files.length} files -> ${runDir}`);
  process.exit(0);
}

const baselinePath = path.join(OUT_DIR, 'baseline', 'hashes.json');
if (!fs.existsSync(baselinePath)) {
  console.error('No baseline found. Run with --save first.');
  process.exit(2);
}
const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
const keys = new Set([...Object.keys(baseline), ...Object.keys(hashes)]);
const changed = [...keys].filter((k) => baseline[k] !== hashes[k]);

if (changed.length) {
  console.log(`MISMATCH: ${changed.length} of ${keys.size} files differ from baseline`);
  for (const k of changed) console.log(`  ${baseline[k] ? (hashes[k] ? 'changed' : 'missing') : 'new'}  ${k}`);
  console.log(`Compare with: diff -r ${path.join(OUT_DIR, 'baseline')} ${runDir}`);
  process.exit(1);
}
console.log(`OK: all ${keys.size} generated Asterisk config files match the baseline`);
