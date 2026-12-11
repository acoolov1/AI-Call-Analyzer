#!/usr/bin/env node
// Live regression check for a running WiseCall instance: pm2 processes, public URLs, and the
// authenticated API surface of the working modules (Asterisk extensions, trunks, routes, COS,
// tenant, servers with a live SSH/AMI/ARI health check; users, permissions, accounts, system).
// Record counts are compared against a saved baseline so data drift is caught too.
//
//   node scripts/verify.mjs --save   # record the baseline counts
//   node scripts/verify.mjs          # check and compare
//
// Auth uses a 5-minute super-admin token minted from the backend's own JWT secret; nothing
// secret is printed. Baseline lives outside the repo (WISECALL_SNAPSHOT_DIR or
// ~/.wisecall-snapshots).

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND = path.join(ROOT, 'apps/backend');
const OUT_DIR = process.env.WISECALL_SNAPSHOT_DIR || path.join(os.homedir(), '.wisecall-snapshots');
const BASELINE = path.join(OUT_DIR, 'verify-baseline.json');
const API = process.env.WISECALL_API || 'http://127.0.0.1:3000/api/v1';
const save = process.argv.includes('--save');

const require = createRequire(path.join(BACKEND, 'package.json'));
require('dotenv').config({ path: path.join(BACKEND, '.env'), quiet: true });
const jwt = require('jsonwebtoken');
const { Client } = require('pg');

let failures = 0;
const report = (ok, label, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`);
};

// 1. Processes
const procs = JSON.parse(execSync('pm2 jlist', { encoding: 'utf8' }));
for (const name of ['wisecall-backend', 'wisecall-frontend']) {
  const p = procs.find((x) => x.name === name);
  report(p?.pm2_env?.status === 'online', `pm2 ${name}`, p ? `${p.pm2_env.status}, node ${p.pm2_env.node_version}` : 'missing');
}

// 2. Public URLs
const publicChecks = [
  ['https://api.wisecall.co/health', 200],
  ['https://app.wisecall.co/login', 200],
  ['https://app.wisecall.co/signup', 200],
  ['https://wisecall.co', 200],
];
for (const [url, expected] of publicChecks) {
  const res = await fetch(url, { redirect: 'manual' });
  report(res.status === expected, `GET ${url}`, String(res.status));
}

// 3. Data + token
const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const su = (await db.query("SELECT id, email FROM core.users WHERE platform_role = 'super_admin' ORDER BY created_at LIMIT 1")).rows[0];
const tenantRow = (await db.query(
  "SELECT account_id, (SELECT mac FROM asterisk.hardware_devices LIMIT 1) AS mac FROM asterisk.tenants WHERE status = 'active' ORDER BY created_at LIMIT 1"
)).rows[0];
const counts = (await db.query(`SELECT
  (SELECT count(*) FROM asterisk.servers)::int         AS servers,
  (SELECT count(*) FROM asterisk.tenants)::int         AS tenants,
  (SELECT count(*) FROM asterisk.extensions)::int      AS extensions,
  (SELECT count(*) FROM asterisk.sip_devices)::int     AS sip_devices,
  (SELECT count(*) FROM asterisk.trunks)::int          AS trunks,
  (SELECT count(*) FROM asterisk.inbound_routes)::int  AS inbound_routes,
  (SELECT count(*) FROM asterisk.outbound_routes)::int AS outbound_routes,
  (SELECT count(*) FROM asterisk.classes_of_service)::int AS classes_of_service,
  (SELECT count(*) FROM core.accounts)::int            AS accounts,
  (SELECT count(*) FROM core.users)::int               AS users`)).rows[0];
await db.end();

const token = jwt.sign({ id: su.id, email: su.email }, process.env.JWT_SECRET, { expiresIn: '5m' });

const call = async (p) => {
  const res = await fetch(`${API}${p}`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
};

// 4. Provisioning endpoint must reject unauthenticated phones
if (tenantRow?.mac) {
  const res = await fetch(`http://127.0.0.1:3000/provision/${tenantRow.mac}.cfg`);
  report(res.status === 401, 'provisioning rejects anonymous request', String(res.status));
}

// 5. Authenticated API surface. Account-scoped endpoints need an account with a live tenant.
const acc = tenantRow ? `accountId=${tenantRow.account_id}` : null;
if (!acc) console.log('skip  account-scoped API checks (no account with an active tenant)');
const accountEndpoints = acc ? [
  `/integrations/asterisk/tenant?${acc}`,
  `/integrations/asterisk/extensions?${acc}`,
  `/integrations/asterisk/extensions/status?${acc}`,
  `/integrations/asterisk/trunks?${acc}`,
  `/integrations/asterisk/trunks/status?${acc}`,
  `/integrations/asterisk/inbound-routes?${acc}`,
  `/integrations/asterisk/outbound-routes?${acc}`,
  `/integrations/asterisk/class-of-service?${acc}`,
  `/integrations/asterisk/numbers?${acc}`,
  `/integrations/asterisk/webphone/config?${acc}`,
  `/devices?${acc}`,
  `/yealink/provision-logs?limit=5&${acc}`,
  `/home/summary?${acc}`,
] : [];
const endpoints = [
  ...accountEndpoints,
  '/integrations/asterisk/servers',
  '/admin/users',
  '/admin/accounts',
  '/admin/permissions',
  '/admin/signup-settings',
  '/admin/system',
];
for (const p of endpoints) {
  const { status } = await call(p);
  report(status === 200, `GET ${p.split('?')[0]}`, String(status));
}

// 6. Live Asterisk server health (SSH, AMI, ARI, ...)
const servers = (await call('/integrations/asterisk/servers')).body?.data || [];
for (const s of servers) {
  const { status, body } = await call(`/integrations/asterisk/servers/${s.id}/health`);
  const checks = body?.data?.checks || body?.data?.lastHealth?.checks || body?.checks || {};
  const bad = Object.entries(checks).filter(([, v]) => v && v.ok === false).map(([k]) => k);
  report(status === 200 && Object.keys(checks).length > 0 && bad.length === 0,
    `server "${s.name}" live health`, `${status} checks=${Object.keys(checks).join(',') || 'none'}${bad.length ? ` failing=${bad.join(',')}` : ''}`);
}

// 7. Record counts vs baseline
fs.mkdirSync(OUT_DIR, { recursive: true, mode: 0o700 });
if (save) {
  fs.writeFileSync(BASELINE, JSON.stringify(counts, null, 2), { mode: 0o600 });
  console.log(`baseline counts saved: ${JSON.stringify(counts)}`);
} else if (fs.existsSync(BASELINE)) {
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  for (const [k, v] of Object.entries(base)) report(counts[k] === v, `count ${k}`, `${counts[k]} (baseline ${v})`);
} else {
  console.log('no baseline counts yet (run with --save)');
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
