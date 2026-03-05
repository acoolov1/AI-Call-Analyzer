import { Client } from 'ssh2';
import { logger } from '../utils/logger.js';
import { FreePbxSshService } from './freepbx-ssh.service.js';

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        const next = line[i + 1];
        if (next === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  out.push(cur);
  return out;
}

function parseCsv(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 1) return { headers: [], rows: [] };

  const headers = parseCsvLine(lines[0]).map((h) => String(h || '').trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length !== headers.length) continue;
    const row = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = cols[j] ?? '';
    }
    rows.push(row);
  }
  return { headers, rows };
}

async function execOverSsh(settings, command, timeoutMs = 30000) {
  const sshConfig = FreePbxSshService.getSshConfig(settings);
  const conn = new Client();

  const execWithTimeout = (cmd) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try {
          conn.end();
        } catch {}
        reject(new Error(`SSH command timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      conn.exec(cmd, { pty: false }, (err, stream) => {
        if (err) {
          clearTimeout(timer);
          return reject(err);
        }
        let stdout = '';
        let stderr = '';
        stream
          .on('close', (code) => {
            clearTimeout(timer);
            const out = String(stdout || '');
            const errText = String(stderr || '');
            if (code && code !== 0) {
              return reject(new Error(errText.trim() || out.trim() || `SSH command failed (code ${code})`));
            }
            resolve(out + (errText ? `\n${errText}` : ''));
          })
          .on('data', (d) => {
            stdout += d.toString('utf-8');
          });
        stream.stderr.on('data', (d) => {
          stderr += d.toString('utf-8');
        });
      });
    });

  await new Promise((resolve, reject) => {
    conn
      .on('ready', resolve)
      .on('error', reject)
      .connect({
        ...sshConfig,
        privateKey: sshConfig.privateKey,
      });
  });

  try {
    return await execWithTimeout(command);
  } finally {
    try {
      conn.end();
    } catch (e) {
      logger.warn({ error: e?.message }, 'Failed to close SSH connection cleanly');
    }
  }
}

function runPhpViaSsh(settings, phpCode, timeoutMs = 180000) {
  const b64 = Buffer.from(phpCode, 'utf-8').toString('base64');
  const cmd = `printf %s '${b64}' | base64 -d | php 2>&1`;
  return execOverSsh(settings, cmd, timeoutMs);
}

async function fwconsoleReload(settings) {
  return await execOverSsh(settings, 'fwconsole reload 2>&1', 120000);
}

function fwconsoleReloadInBackground(settings) {
  fwconsoleReload(settings).catch((e) => {
    logger.error({ error: e?.message }, 'Background fwconsole reload failed');
  });
}

async function bulkhandlerExportExtensionsCsv(settings) {
  const cmd =
    `php -r 'require_once "/etc/freepbx.conf"; ` +
    `$f=FreePBX::Create(); $f->Bulkhandler()->export("extensions", array());' 2>&1`;
  return await execOverSsh(settings, cmd, 120000);
}

function mapRowToExtension(row) {
  const extensionId = String(row?.extension || row?.extensionId || '').trim();
  const tech = String(row?.tech || '').trim() || 'pjsip';
  const dial = String(row?.dial || '').trim();
  const name = row?.name !== undefined ? String(row.name) : '';
  const outboundCid = row?.outboundcid !== undefined ? String(row.outboundcid || '') : '';
  const vmEnableRaw = String(row?.voicemail_enable ?? '').trim().toLowerCase();
  const vmEnabled = vmEnableRaw === 'yes' || vmEnableRaw === 'true' || vmEnableRaw === 'enabled';
  const secret = row?.secret !== undefined ? String(row.secret || '') : '';

  return {
    extensionId,
    name: name ? name : null,
    outboundCid,
    vmEnabled,
    vmPassword: '',
    extPassword: secret,
    tech,
    dial,
  };
}

export class FreepbxToolingExtensionsService {
  static async listExtensions(settings) {
    const csv = await bulkhandlerExportExtensionsCsv(settings);
    const { headers, rows } = parseCsv(csv);
    if (!headers.length) return { totalCount: 0, extensions: [] };

    const exts = rows
      .map(mapRowToExtension)
      .filter((e) => /^\d+$/.test(e.extensionId))
      .filter((e) => String(e.tech || '').toLowerCase() === 'pjsip');

    return { totalCount: exts.length, extensions: exts };
  }

  static async getExtension(settings, extensionId) {
    const list = await this.listExtensions(settings);
    const ext = list.extensions.find((e) => String(e.extensionId) === String(extensionId));
    if (!ext) throw new Error('Extension not found');
    return ext;
  }

  static async createExtension(settings, params) {
    const extensionId = String(params?.extensionId || '').trim();
    const name = String(params?.name || '').trim();
    const outboundCid = params?.outboundCid ? String(params.outboundCid).trim() : '';
    const secret = params?.secret ? String(params.secret) : '';
    const vmEnable = params?.vmEnable !== false;
    const vmPassword = params?.vmPassword ? String(params.vmPassword).replace(/\D/g, '') : '';

    if (!/^\d+$/.test(extensionId)) throw new Error('Extension number must be numeric');
    if (!name) throw new Error('Display name is required');
    if (!secret) throw new Error('SIP password is required');

    const payload = Buffer.from(
      JSON.stringify({ extensionId, name, outboundCid, secret, vmEnable, vmPassword }),
      'utf-8'
    ).toString('base64');

    const php = `<?php
require_once "/etc/freepbx.conf";
$p = json_decode(base64_decode("${payload}"), true);
$ext = $p["extensionId"];
$name = $p["name"];
$cid = $p["outboundCid"];
$secret = $p["secret"];
$vmEnable = !empty($p["vmEnable"]);
$vmpwd = preg_replace("/\\D/", "", (string)($p["vmPassword"] ?? ""));

$f = FreePBX::Create();
$core = $f->Core;
$vm = $f->Voicemail;

// 1) Voicemail
if ($vmEnable) {
    if ($vmpwd === "") $vmpwd = $ext;
    $vm->addMailbox($ext, array(
        "vm" => "enabled", "vmpwd" => $vmpwd, "name" => $name,
        "vmcontext" => "default", "email" => "", "pager" => "", "options" => "",
        "passlogin" => "passlogin=no"
    ));
} else {
    $vm->delMailbox($ext);
}

// 2) User (addUser with editmode=false = create)
$uset = $core->generateDefaultUserSettings($ext, $name);
$uset["name"] = $name;
$uset["sipname"] = $ext;
$uset["outboundcid"] = $cid;
$core->addUser($ext, $uset, false);

// 3) Device (addDevice with editmode=false = create)
$flag = 0;
$dset = $core->generateDefaultDeviceSettings("pjsip", $ext, $name, "", $flag);
$dset["secret"]["value"] = $secret;
$dset["description"]["value"] = $name;
$dset["user"]["value"] = $ext;
$dset["defaultuser"]["value"] = $ext;
$dset["devicetype"]["value"] = "fixed";
$core->addDevice($ext, "pjsip", $dset, false);

echo "ok";
`;

    const out = await runPhpViaSsh(settings, php);
    if (!String(out).includes('ok')) {
      throw new Error(String(out).trim() || 'Failed to create extension');
    }

    fwconsoleReloadInBackground(settings);

    return {
      extensionId,
      name,
      outboundCid,
      vmEnabled: vmEnable,
      vmPassword: '',
      extPassword: secret,
      tech: 'pjsip',
      dial: `PJSIP/${extensionId}`,
    };
  }

  /**
   * Update an extension using FreePBX Core->addUser/addDevice with editmode=true.
   * This is the same internal path the FreePBX GUI uses for "Save Extension".
   * Reads current state, merges changes, applies update, and returns result — all in one PHP call.
   */
  static async updateExtension(settings, params) {
    const extensionId = String(params?.extensionId || '').trim();
    if (!/^\d+$/.test(extensionId)) throw new Error('Valid extension number is required');

    const payload = Buffer.from(
      JSON.stringify({
        extensionId,
        name: params?.name !== undefined ? String(params.name).trim() : null,
        outboundCid: params?.outboundCid !== undefined ? String(params.outboundCid).trim() : null,
        secret: params?.secret !== undefined ? String(params.secret) : null,
        vmEnable: params?.vmEnable !== undefined ? Boolean(params.vmEnable) : null,
        vmPassword: params?.vmPassword !== undefined ? String(params.vmPassword || '').replace(/\D/g, '') : null,
      }),
      'utf-8'
    ).toString('base64');

    const php = `<?php
require_once "/etc/freepbx.conf";
$p = json_decode(base64_decode("${payload}"), true);
$ext = $p["extensionId"];

$f = FreePBX::Create();
$core = $f->Core;
$vm = $f->Voicemail;

// Read current state
$existing = $core->getUser($ext);
if (empty($existing)) { fwrite(STDERR, "Extension not found"); exit(1); }
$dev = $core->getDevice($ext);
if (empty($dev)) { fwrite(STDERR, "Device not found"); exit(1); }

// Merge: use provided value or fall back to current
$name = $p["name"] !== null ? $p["name"] : (string)($existing["name"] ?? "");
$cid = $p["outboundCid"] !== null ? $p["outboundCid"] : (string)($existing["outboundcid"] ?? "");
$secret = $p["secret"] !== null ? $p["secret"] : (string)($dev["secret"]["value"] ?? "");

$curVmEnabled = false;
$mb = $vm->getMailbox($ext);
if (!empty($mb) && isset($mb["vmcontext"]) && $mb["vmcontext"] !== "novm") $curVmEnabled = true;

$vmEnable = $p["vmEnable"] !== null ? (bool)$p["vmEnable"] : $curVmEnabled;
$curVmpwd = "";
if (!empty($mb["pwd"])) $curVmpwd = preg_replace("/\\D/", "", $mb["pwd"]);
$vmpwd = $p["vmPassword"] !== null ? $p["vmPassword"] : $curVmpwd;
if ($vmEnable && $vmpwd === "") $vmpwd = $ext;

if ($name === "") { fwrite(STDERR, "Display name is required"); exit(1); }

// 1) Voicemail
if ($vmEnable) {
    $vm->addMailbox($ext, array(
        "vm" => "enabled", "vmpwd" => $vmpwd, "name" => $name,
        "vmcontext" => "default", "email" => "", "pager" => "", "options" => "",
        "passlogin" => "passlogin=no"
    ));
} else {
    $vm->delMailbox($ext);
}

// 2) User: del + re-add(editmode=true) — standard FreePBX edit pattern (core_users_edit)
$uset = $existing;
$uset["name"] = $name;
$uset["outboundcid"] = $cid;
$core->delUser($ext, true);
$core->addUser($ext, $uset, true);

// 3) Device: del + re-add(editmode=true) — standard FreePBX edit pattern (core_devices_configprocess)
$flag = 0;
$dset = $core->generateDefaultDeviceSettings("pjsip", $ext, $name, "", $flag);
$dset["secret"]["value"] = $secret;
$dset["description"]["value"] = $name;
$dset["user"]["value"] = $ext;
$dset["defaultuser"]["value"] = $ext;
$dset["devicetype"]["value"] = "fixed";
$core->delDevice($ext, true);
$core->addDevice($ext, "pjsip", $dset, true);

// Return result as JSON so Node doesn't need a second round trip
echo json_encode(array(
    "extensionId" => $ext,
    "name" => $name,
    "outboundCid" => $cid,
    "extPassword" => $secret,
    "vmEnabled" => $vmEnable,
    "tech" => "pjsip",
    "dial" => "PJSIP/" . $ext
));
`;

    const out = await runPhpViaSsh(settings, php);
    let result;
    try {
      result = JSON.parse(String(out).trim());
    } catch {
      throw new Error(String(out).trim() || 'Failed to update extension');
    }

    fwconsoleReloadInBackground(settings);

    return { ...result, vmPassword: '' };
  }

  static async deleteExtension(settings, extensionId) {
    const ext = String(extensionId || '').trim();
    if (!/^\d+$/.test(ext)) throw new Error('Valid extension number is required');

    const payload = Buffer.from(JSON.stringify({ extensionId: ext }), 'utf-8').toString('base64');

    const php = `<?php
require_once "/etc/freepbx.conf";
$p = json_decode(base64_decode("${payload}"), true);
$ext = $p["extensionId"];

$f = FreePBX::Create();
$core = $f->Core;
$vm = $f->Voicemail;

$vm->delMailbox($ext);
$core->delDevice($ext, false);
$core->delUser($ext, false);

echo "ok";
`;

    const out = await runPhpViaSsh(settings, php);
    if (!String(out).includes('ok')) {
      throw new Error(String(out).trim() || 'Failed to delete extension');
    }

    fwconsoleReloadInBackground(settings);
    return { extensionId: ext, message: 'Extension deleted successfully' };
  }
}
