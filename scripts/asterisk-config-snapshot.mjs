#!/usr/bin/env node
// Render every tenant's (and every server's system) Asterisk config with the same renderer the
// apply layer uses, WITHOUT pushing to Asterisk or writing to the database, and compare it to a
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
const { renderTenantConfig, renderSystemConfig } = await src('pbx/asterisk/config-renderer.js');
const { getVersionProfile } = await src('pbx/asterisk/version-profiles/index.js');
const { closeAsteriskPool } = await src('pbx/asterisk/db.js');
const { getPool } = await src('config/database.ts');

const files = [];
for (const s of await AsteriskServer.list()) {
  const server = await AsteriskServer.getByIdWithSecrets(s.id);
  const profile = getVersionProfile(server.asterisk_version || server.target_version);
  const rendered = await renderSystemConfig(s.id, profile);
  for (const tenant of await AsteriskTenant.listByServer(s.id)) {
    rendered.push(...(await renderTenantConfig(tenant, profile)));
  }
  files.push(...rendered.map((f) => ({ ...f, key: `${s.id}:${f.path}` })));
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
