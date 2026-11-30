import { Client as SshClient } from 'ssh2';
import { FreePbxSshService } from './freepbx-ssh.service.js';
import { logger } from '../../../utils/logger.js';

function sshExec(conn, command, timeoutMs = 15000) {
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

function parseDevicesOutput(output) {
  const items = [];
  const text = String(output || '').trim();
  if (!text) return items;
  for (const line of text.split('\n')) {
    const parts = line.trim().split('\t');
    const number = String(parts[0] || '').trim();
    if (!number) continue;
    const name = parts.length >= 2 ? String(parts[1] || '').trim() : '';
    items.push({ number, name: name || null });
  }
  return items;
}

function parseContactsOutput(output) {
  const onlineSet = new Set();
  const text = String(output || '').trim();
  if (!text || text.includes('ERROR')) return onlineSet;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('Contact:')) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 4) continue;
    const aorContact = parts[1] || '';
    const aor = aorContact.split('/')[0];
    if (!aor || aor.startsWith('<')) continue;
    const hasAvail = parts.some((p) => p === 'Avail' || p === 'Available');
    if (hasAvail && /^\d+$/.test(aor)) {
      onlineSet.add(aor);
    }
  }
  return onlineSet;
}

/**
 * Parses open ports from iptables -S output by traversing the FreePBX
 * zone-external chain. Only reports ports reachable from external/WAN zone.
 */
function parseOpenPortsFromIptables(iptablesRules) {
  const lines = String(iptablesRules || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const rulesByChain = new Map();
  const chainNames = new Set();

  for (const line of lines) {
    if (line.startsWith('-N ')) {
      const name = line.slice(3).trim();
      if (name) chainNames.add(name);
    }
    if (line.startsWith('-A ')) {
      const parts = line.split(/\s+/);
      const chain = parts[1];
      if (!rulesByChain.has(chain)) rulesByChain.set(chain, []);
      rulesByChain.get(chain).push(line);
    }
  }

  const extractPortsFromRule = (rule) => {
    const protoMatch = rule.match(/\s-p\s+(tcp|udp)\b/i);
    const proto = protoMatch ? protoMatch[1].toLowerCase() : null;
    if (!proto) return [];

    const found = [];
    const dportMatch = rule.match(/\s--dport\s+(\d+)(?::(\d+))?\b/);
    if (dportMatch) {
      const start = dportMatch[1];
      const end = dportMatch[2];
      found.push({ port: end ? `${start}-${end}` : start, proto });
      return found;
    }
    const dportsMatch = rule.match(/\s--dports\s+([0-9,]+)\b/);
    if (dportsMatch) {
      for (const p of dportsMatch[1].split(',').map((x) => x.trim()).filter(Boolean)) {
        found.push({ port: p, proto });
      }
    }
    return found;
  };

  const getJumpTarget = (rule) => {
    const m = rule.match(/\s-j\s+([A-Za-z0-9_.-]+)\b/);
    return m ? m[1] : null;
  };

  if (!chainNames.has('zone-external') && !rulesByChain.has('zone-external')) {
    return [];
  }

  const visited = new Set();
  const stack = ['zone-external'];
  const results = new Set();

  while (stack.length) {
    const chain = stack.pop();
    if (!chain || visited.has(chain)) continue;
    visited.add(chain);
    const rules = rulesByChain.get(chain) || [];
    for (const rule of rules) {
      const target = getJumpTarget(rule);
      if (!target) continue;
      if (target === 'ACCEPT') {
        for (const { port, proto } of extractPortsFromRule(rule)) {
          results.add(`${port}/${proto}`);
        }
        continue;
      }
      if (chainNames.has(target) || rulesByChain.has(target)) {
        stack.push(target);
      }
    }
  }

  const arr = Array.from(results);
  arr.sort((a, b) => {
    const [pa, proA] = a.split('/');
    const [pb, proB] = b.split('/');
    if (proA !== proB) return proA.localeCompare(proB);
    const na = parseInt(pa.split('-')[0], 10);
    const nb = parseInt(pb.split('-')[0], 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return a.localeCompare(b);
  });
  return arr;
}

function parseFail2banJails(statusOutput) {
  const text = String(statusOutput || '').trim();
  if (!text || text.includes('NO_FAIL2BAN')) return [];
  const match = text.match(/Jail list:\s*(.+)/);
  if (!match) return [];
  return match[1].split(',').map((j) => j.trim()).filter(Boolean);
}

function parseFail2banJailDetail(detailOutput) {
  const text = String(detailOutput || '').trim();
  const currentlyBanned = text.match(/Currently banned:\s*(\d+)/);
  const totalBanned = text.match(/Total banned:\s*(\d+)/);
  const currentlyFailed = text.match(/Currently failed:\s*(\d+)/);
  return {
    currentlyBanned: currentlyBanned ? parseInt(currentlyBanned[1], 10) : 0,
    totalBanned: totalBanned ? parseInt(totalBanned[1], 10) : 0,
    currentlyFailed: currentlyFailed ? parseInt(currentlyFailed[1], 10) : 0,
  };
}

function parseFail2banBannedIps(detailOutput) {
  const text = String(detailOutput || '').trim();
  const match = text.match(/(?:Banned IP list|IP list):[ \t]*(.*)$/m);
  if (!match || !match[1].trim()) return [];
  return match[1]
    .trim()
    .split(/\s+/)
    .map((ip) => ip.trim())
    .filter(Boolean);
}

async function buildFail2banSnapshot(conn, statusOutput) {
  const jailNames = parseFail2banJails(statusOutput);
  const jails = [];
  const banned = [];

  for (const jailName of jailNames) {
    try {
      const detail = await sshExec(conn, `fail2ban-client status ${jailName} 2>/dev/null`, 5000);
      const parsed = parseFail2banJailDetail(detail.stdout);
      const bannedIps = parseFail2banBannedIps(detail.stdout);

      jails.push({ name: jailName, ...parsed });
      for (const ip of bannedIps) {
        banned.push({ ip, jail: jailName });
      }
    } catch {
      jails.push({ name: jailName, currentlyBanned: 0, totalBanned: 0, currentlyFailed: 0 });
    }
  }

  return {
    jailNames,
    jails,
    banned,
    totalBanned: jails.reduce((sum, jail) => sum + jail.currentlyBanned, 0),
  };
}

function parseTrustedZone(output) {
  const text = String(output || '').trim();
  if (!text || text.includes('NO_TRUSTED')) return [];
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const ips = [];
  for (const line of lines) {
    if (line.startsWith('All entries')) continue;
    if (/^[\d./:a-fA-F]+$/.test(line)) ips.push(line);
  }
  return ips;
}

function parseListeningServices(output) {
  const text = String(output || '').trim();
  if (!text || text.includes('NO_SS')) return [];
  const lines = text.split('\n');
  const services = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].trim().split(/\s+/);
    if (cols.length < 6) continue;
    const proto = cols[0];
    const localAddr = cols[4];
    const process = cols[5] || '';
    const procMatch = process.match(/\("([^"]+)"/);
    services.push({
      proto,
      address: localAddr,
      process: procMatch ? procMatch[1] : process,
    });
  }
  return services;
}

function escapePhpDQ(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$');
}

function normalizeIpList(raw) {
  const seen = new Set();
  for (const ip of String(raw || '').replace(/\\n/g, '\n').split(/\s+/)) {
    if (ip) seen.add(ip);
  }
  return [...seen].join(' ');
}

export class FreepbxMonitorService {

  /**
   * Fetch all system metrics via a single SSH connection.
   * Compatible with FreePBX 15 and 16.
   */
  static async getSystemInfo(settings) {
    const conn = await sshConnect(settings);
    try {
      const [
        memRes,
        diskRes,
        loadRes,
        uptimeRes,
        versionRes,
        channelsRes,
        devicesRes,
        contactsRes,
        fpbxVersionRes,
      ] = await Promise.all([
        sshExec(conn, `free -m | grep Mem | awk '{printf "%.1f/%.1fGB (%.0f%%)", $3/1024, $2/1024, $3/$2*100}' 2>&1`, 5000),
        sshExec(conn, `df -h / | tail -1 | awk '{printf "%s/%s (%s)", $3, $2, $5}' 2>&1`, 5000),
        sshExec(conn, `cat /proc/loadavg 2>/dev/null`, 5000),
        sshExec(conn, `asterisk -rx "core show uptime" 2>&1`, 5000),
        sshExec(conn, `asterisk -rx "core show version" 2>&1`, 5000),
        sshExec(conn, `asterisk -rx "core show channels count" 2>&1`, 5000),
        sshExec(conn, `mysql asterisk -sN -e "SELECT id, description FROM devices WHERE tech = 'pjsip' AND id REGEXP '^[0-9]+$' ORDER BY CAST(id AS UNSIGNED)" 2>&1`, 10000),
        sshExec(conn, `asterisk -rx "pjsip show contacts" 2>&1`, 10000),
        sshExec(conn, `fwconsole -V 2>/dev/null || echo "UNKNOWN"`, 5000),
      ]);

      // top -bn2: first iteration is an instantaneous snapshot (inaccurate),
      // second iteration measures actual usage over the ~1s delay between samples.
      const cpuRes = await sshExec(conn, `top -bn2 -d1 | grep "Cpu(s)" | tail -1 | sed 's/.*, *\\([0-9.]*\\) *id.*/\\1/' | awk '{printf "%.1f", 100 - $1}' 2>&1`, 15000);

      const devices = parseDevicesOutput(devicesRes.stdout);
      const onlineSet = parseContactsOutput(contactsRes.stdout);

      const totalExtensions = devices.length;
      const onlineExtensions = devices.filter((d) => onlineSet.has(d.number)).length;

      let systemUptime = '';
      let lastReload = '';
      for (const line of (uptimeRes.stdout || '').split('\n')) {
        const trimmed = line.trim();
        if (trimmed.startsWith('System uptime:')) {
          systemUptime = trimmed.replace('System uptime:', '').trim();
        } else if (trimmed.startsWith('Last reload:')) {
          lastReload = trimmed.replace('Last reload:', '').trim();
        }
      }

      let asteriskVersion = '';
      const verMatch = (versionRes.stdout || '').match(/Asterisk\s+([\d.]+)/);
      if (verMatch) asteriskVersion = verMatch[1];

      let activeChannels = 0;
      let activeCalls = 0;
      let callsProcessed = 0;
      for (const line of (channelsRes.stdout || '').split('\n')) {
        const trimmed = line.trim();
        const chanMatch = trimmed.match(/^(\d+)\s+active channel/);
        if (chanMatch) activeChannels = parseInt(chanMatch[1], 10);
        const callMatch = trimmed.match(/^(\d+)\s+active call/);
        if (callMatch) activeCalls = parseInt(callMatch[1], 10);
        const procMatch = trimmed.match(/^(\d+)\s+calls processed/);
        if (procMatch) callsProcessed = parseInt(procMatch[1], 10);
      }

      let freepbxVersion = '';
      const fpbxMatch = (fpbxVersionRes.stdout || '').match(/(\d+\.\d+\.\d+[\d.]*)/);
      if (fpbxMatch) freepbxVersion = fpbxMatch[1];

      const loadParts = (loadRes.stdout || '').split(/\s+/);
      const loadAverage = loadParts.length >= 3
        ? `${loadParts[0]} ${loadParts[1]} ${loadParts[2]}`
        : loadRes.stdout || 'N/A';

      return {
        cpu: cpuRes.stdout ? `${cpuRes.stdout}%` : 'N/A',
        memory: memRes.stdout || 'N/A',
        disk: diskRes.stdout || 'N/A',
        loadAverage,
        asteriskVersion: asteriskVersion || 'N/A',
        freepbxVersion: freepbxVersion || 'N/A',
        systemUptime: systemUptime || 'N/A',
        lastReload: lastReload || 'N/A',
        activeChannels,
        activeCalls,
        callsProcessed,
        extensions: {
          online: onlineExtensions,
          total: totalExtensions,
        },
      };
    } finally {
      conn.end();
    }
  }

  /**
   * Fetch all firewall/security metrics via a single SSH connection.
   * Compatible with FreePBX 15 and 16.
   */
  static async getFirewallInfo(settings) {
    const conn = await sshConnect(settings);
    try {
      const [
        iptablesRes,
        fail2banStatusRes,
        fail2banJailsRes,
        trustedRes,
        ssRes,
      ] = await Promise.all([
        sshExec(conn, `iptables -S 2>/dev/null || echo "NO_IPTABLES"`, 10000),
        sshExec(conn, `if systemctl is-active fail2ban >/dev/null 2>&1; then echo "active"; else echo "inactive"; fi`, 5000),
        sshExec(conn, `fail2ban-client status 2>/dev/null || echo "NO_FAIL2BAN"`, 5000),
        sshExec(conn, `fwconsole firewall list trusted 2>/dev/null || echo "NO_TRUSTED"`, 5000),
        sshExec(conn, `ss -tulpn 2>/dev/null || echo "NO_SS"`, 5000),
      ]);

      const iptablesRaw = iptablesRes.stdout || '';
      const hasFpbxChains = iptablesRaw.includes('fpbxfirewall') || iptablesRaw.includes('zone-external');
      const firewallStatus = hasFpbxChains ? 'active' : 'inactive';
      const openPorts = parseOpenPortsFromIptables(iptablesRaw);
      const fail2banStatus = fail2banStatusRes.stdout === 'active' ? 'active' : 'inactive';
      const fail2ban = await buildFail2banSnapshot(conn, fail2banJailsRes.stdout);

      const trustedIps = parseTrustedZone(trustedRes.stdout);
      const listeningServices = parseListeningServices(ssRes.stdout);

      return {
        firewallStatus,
        fail2banStatus,
        openPorts,
        jails: fail2ban.jails,
        banned: fail2ban.banned,
        totalBanned: fail2ban.totalBanned,
        trustedIps,
        listeningServices,
      };
    } finally {
      conn.end();
    }
  }

  /**
   * List all known network definitions with their zone and description.
   * Uses the FreePBX Firewall PHP API.
   */
  static async listNetworks(settings) {
    const conn = await sshConnect(settings);
    try {
      const phpCode = `require "/etc/freepbx.conf"; $f=FreePBX::Create(); $fw=$f->Firewall; $maps=$fw->getConfig("networkmaps"); $desc=$fw->getConfig("descriptions","network"); if(!is_array($maps)) $maps=[]; if(!is_array($desc)) $desc=[]; $out=[]; foreach($maps as $net=>$zone){ $out[]=["network"=>$net,"zone"=>$zone,"description"=>isset($desc[$net])?$desc[$net]:""]; } echo json_encode($out);`;
      const { stdout, code } = await sshExec(conn, `php -r '${phpCode}' 2>&1`, 15000);
      if (code !== 0 || !stdout.startsWith('[')) {
        throw new Error(stdout || 'Failed to list firewall networks');
      }
      return JSON.parse(stdout);
    } finally {
      conn.end();
    }
  }

  /**
   * Add a network to a firewall zone with optional description.
   * Uses FreePBX's addNetworkToZone() which handles validation, storage, and iptables hook.
   */
  static async addNetwork(settings, { network, zone, description }) {
    const conn = await sshConnect(settings);
    try {
      const net = escapePhpDQ(network);
      const z = escapePhpDQ(zone);
      const d = escapePhpDQ(description || '');
      const phpCode = `require "/etc/freepbx.conf"; $f=FreePBX::Create(); $fw=$f->Firewall; $fw->addNetworkToZone("${net}","${z}","${d}"); echo "OK";`;
      const { stdout, code } = await sshExec(conn, `php -r '${phpCode}' 2>&1`, 15000);
      if (code !== 0 || !stdout.includes('OK')) {
        throw new Error(stdout || 'Failed to add network');
      }
    } finally {
      conn.end();
    }
  }

  /**
   * Change an existing network's zone and/or description.
   * Uses FreePBX's changeNetworksZone() for zone changes and direct setConfig for description-only updates.
   */
  static async updateNetwork(settings, { network, zone, description }) {
    const conn = await sshConnect(settings);
    try {
      const net = escapePhpDQ(network);
      const z = escapePhpDQ(zone);
      const d = escapePhpDQ(description || '');
      const phpCode = `require "/etc/freepbx.conf"; $f=FreePBX::Create(); $fw=$f->Firewall; $fw->changeNetworksZone("${net}","${z}","${d}"); $desc=$fw->getConfig("descriptions","network"); if(!is_array($desc)) $desc=[]; $desc["${net}"]="${d}"; $fw->setConfig("descriptions",$desc,"network"); echo "OK";`;
      const { stdout, code } = await sshExec(conn, `php -r '${phpCode}' 2>&1`, 15000);
      if (code !== 0 || !stdout.includes('OK')) {
        throw new Error(stdout || 'Failed to update network');
      }
    } finally {
      conn.end();
    }
  }

  /**
   * Remove a network from the firewall.
   * Uses FreePBX's removeNetwork() which cleans up maps, descriptions, hidden nets, host maps, and runs the hook.
   */
  static async removeNetwork(settings, { network }) {
    const conn = await sshConnect(settings);
    try {
      const net = escapePhpDQ(network);
      const phpCode = `require "/etc/freepbx.conf"; $f=FreePBX::Create(); $fw=$f->Firewall; $fw->removeNetwork("${net}"); echo "OK";`;
      const { stdout, code } = await sshExec(conn, `php -r '${phpCode}' 2>&1`, 15000);
      if (code !== 0 || !stdout.includes('OK')) {
        throw new Error(stdout || 'Failed to remove network');
      }
    } finally {
      conn.end();
    }
  }

  /**
   * Fetch Intrusion Detection status, settings, and currently banned IPs
   * using the FreePBX Sysadmin PHP API (the authoritative source).
   *
   * Whitelist storage depends on the Firewall "id_sync_fw" setting:
   *  - legacy (FreePBX 15/16 default): Sysadmin ids.fail2ban_whitelist
   *  - enabled/disabled (FreePBX 17 default): Firewall custom_whitelist, merged
   *    with zone IPs into dynamic_whitelist; fail2ban_whitelist is kept empty.
   */
  static async getIntrusionDetection(settings) {
    const conn = await sshConnect(settings);
    try {
      const php = [
        'require "/etc/freepbx.conf";',
        '$f=FreePBX::Create();',
        '$out=$f->Sysadmin->getIntrusionDetection();',
        '$mode="legacy"; $custom=""; $dynamic="";',
        'try {',
        '  $fw=$f->Firewall;',
        '  $adv=method_exists($fw,"getAdvancedSettings") ? $fw->getAdvancedSettings() : $fw->getConfig("advancedsettings");',
        '  if (is_array($adv) && isset($adv["id_sync_fw"]) && $adv["id_sync_fw"]!=="legacy" && method_exists($fw,"buildCustomWhitelist")) {',
        '    $mode="synced";',
        '    $custom=(string)$fw->getConfig("custom_whitelist");',
        '    $dynamic=(string)$fw->getConfig("dynamic_whitelist");',
        '  }',
        '} catch (\\Throwable $e) {}',
        '$out["wisecall_whitelist"]=["mode"=>$mode,"custom"=>$custom,"dynamic"=>$dynamic];',
        'echo json_encode($out);',
      ].join(' ');
      const [idsRes, jailListRes] = await Promise.all([
        sshExec(conn, `php -r '${php}' 2>&1`, 15000),
        sshExec(conn, 'fail2ban-client status 2>&1', 5000),
      ]);

      let idsData;
      try { idsData = JSON.parse((idsRes.stdout || '').trim()); } catch { idsData = null; }

      const status = idsData?.status === 'running' ? 'running' : 'stopped';
      const ids = idsData?.ids || {};
      const bantime = ids.fail2ban_ban_time || '';
      const maxretry = ids.fail2ban_max_retry || '';
      const findtime = ids.fail2ban_find_time || '';
      const wl = idsData?.wisecall_whitelist || {};
      const whitelistMode = wl.mode === 'synced' ? 'synced' : 'legacy';
      const whitelist = normalizeIpList(whitelistMode === 'synced' ? wl.custom : ids.fail2ban_whitelist);
      const effectiveWhitelist = whitelistMode === 'synced' ? normalizeIpList(wl.dynamic) : whitelist;
      const fail2ban = await buildFail2banSnapshot(conn, jailListRes.stdout);

      return {
        status,
        bantime,
        maxretry,
        findtime,
        whitelist,
        whitelistMode,
        effectiveWhitelist,
        banned: fail2ban.banned,
        totalBanned: fail2ban.totalBanned,
        jails: fail2ban.jailNames,
      };
    } finally {
      conn.end();
    }
  }

  /**
   * Update Intrusion Detection settings via Sysadmin->sync_fw(),
   * which persists to the FreePBX DB and regenerates jail.local.
   *
   * In synced mode (FreePBX 17 default) the whitelist is written the same way
   * the Firewall module's own "saveids" handler does it: custom_whitelist +
   * trusted zone, then updateWhitelist() pushes all zone IPs into fail2ban.
   * The submitted whitelist replaces the custom list, so removed IPs are also
   * dropped from the trusted zone.
   */
  static async updateIntrusionDetection(settings, { bantime, maxretry, findtime, whitelist }) {
    const conn = await sshConnect(settings);
    try {
      const wlSpaces = escapePhpDQ(
        (whitelist || '').split(/[\s,]+/).filter(Boolean).join(' ')
      );
      const php = [
        'require "/etc/freepbx.conf";',
        '$f=FreePBX::Create();',
        '$s=$f->Sysadmin;',
        '$cur=$s->getIntrusionDetection();',
        '$ids=$cur["ids"];',
        `$ids["fail2ban_ban_time"]="${escapePhpDQ(bantime)}";`,
        `$ids["fail2ban_max_retry"]="${escapePhpDQ(maxretry)}";`,
        `$ids["fail2ban_find_time"]="${escapePhpDQ(findtime)}";`,
        `$wlSpaces="${wlSpaces}";`,
        '$fw=null; $synced=false;',
        'try {',
        '  $fw=$f->Firewall;',
        '  $adv=method_exists($fw,"getAdvancedSettings") ? $fw->getAdvancedSettings() : $fw->getConfig("advancedsettings");',
        '  $synced=is_array($adv) && isset($adv["id_sync_fw"]) && $adv["id_sync_fw"]!=="legacy" && method_exists($fw,"buildCustomWhitelist");',
        '} catch (\\Throwable $e) {}',
        'if (!$synced) {',
        '  $ids["fail2ban_whitelist"]=str_replace(" ","\\n",$wlSpaces);',
        '  $s->sync_fw($ids);',
        '  echo "OK"; exit;',
        '}',
        '$sy=$fw->getConfig("syncing");',
        'if (is_numeric($sy) && time()-(int)$sy < 300) { echo "ERR:Whitelist sync already in progress on the PBX, try again shortly"; exit; }',
        '$oldIds=$cur["ids"]; unset($oldIds["fail2ban_whitelist"]);',
        '$newIds=$ids; unset($newIds["fail2ban_whitelist"]);',
        '$ids["fail2ban_whitelist"]="";',
        'if (array_diff_assoc($newIds,$oldIds) || (isset($cur["ids"]["fail2ban_whitelist"]) && $cur["ids"]["fail2ban_whitelist"]!=="")) { $s->sync_fw($ids); }',
        '$want=[]; foreach (explode(" ",$wlSpaces) as $x) { $x=trim($x); if ($x!=="") { $want[]=$x; } }',
        '$want=array_values(array_unique($want));',
        '$prev=[]; foreach (explode("\\n",(string)$fw->getConfig("custom_whitelist")) as $x) { $x=trim($x); if ($x!=="") { $prev[]=$x; } }',
        '$fw->setConfig("custom_whitelist","");',
        '$built=[];',
        'if ($want) {',
        '  $r=$fw->buildCustomWhitelist(implode("\\n",$want));',
        '  if (is_array($r)) { $fw->setConfig("custom_whitelist",implode("\\n",$prev)); echo "ERR:".$r["message"]; exit; }',
        '  $fw->setConfig("custom_whitelist",$r);',
        '  $built=explode("\\n",$r);',
        '}',
        '$trusted=explode("\\n",(string)$fw->getipzone("trusted"));',
        'foreach (array_diff($prev,$built) as $gone) {',
        '  foreach ($trusted as $t) { $p=explode("/",$t); if ($t===$gone || $p[0]===$gone) { $fw->removeNetwork($t); } }',
        '}',
        '$zl=[]; foreach ($fw->getipzone("all") as $zone=>$zips) { foreach ($zips as $v) { $zl[]=$v; } }',
        '$fw->setConfig("syncing",strtotime("now"));',
        '$fw->updateWhitelist(implode("\\n",$zl));',
        '$fw->setConfig("syncing","no");',
        'echo "OK";',
      ].join(' ');

      const { stdout } = await sshExec(conn, `php -r '${php}' 2>&1`, 60000);
      const out = (stdout || '').trim();
      const errMatch = out.match(/ERR:(.*)$/m);
      if (errMatch) throw new Error(errMatch[1].trim());
      if (!out.includes('OK')) {
        throw new Error(out || 'sync_fw did not return OK');
      }
    } finally {
      conn.end();
    }
  }

  /** Stop the fail2ban service via Sysadmin hook */
  static async stopFail2ban(settings) {
    const conn = await sshConnect(settings);
    try {
      const php = `require "/etc/freepbx.conf"; FreePBX::Create()->Sysadmin->runHook("fail2ban-stop"); echo "OK";`;
      const { stdout } = await sshExec(conn, `php -r '${php}' 2>&1`, 20000);
      if (!(stdout || '').includes('OK')) {
        throw new Error(stdout || 'Failed to stop fail2ban');
      }
    } finally {
      conn.end();
    }
  }

  /** Restart the fail2ban service via Sysadmin hooks (generate + start) */
  static async restartFail2ban(settings) {
    const conn = await sshConnect(settings);
    try {
      const php = `require "/etc/freepbx.conf"; $s=FreePBX::Create()->Sysadmin; $s->runHook("fail2ban-stop"); $s->runHook("fail2ban-generate"); $s->runHook("fail2ban-start"); echo "OK";`;
      const { stdout } = await sshExec(conn, `php -r '${php}' 2>&1`, 30000);
      if (!(stdout || '').includes('OK')) {
        throw new Error(stdout || 'Failed to restart fail2ban');
      }
    } finally {
      conn.end();
    }
  }

  /** Unban an IP from all fail2ban jails */
  static async unbanIp(settings, { ip }) {
    const conn = await sshConnect(settings);
    try {
      const safeIp = ip.replace(/[^0-9a-fA-F.:\/]/g, '');
      const php = `require "/etc/freepbx.conf"; FreePBX::Create()->Firewall->runHook("dynamic-jails", array("action"=>"unbanip","ip"=>"${escapePhpDQ(safeIp)}")); echo "OK";`;
      await sshExec(conn, `php -r '${php}' 2>&1`, 15000);
    } finally {
      conn.end();
    }
  }

  /**
   * List all firewall services with their current zone assignments.
   * Returns array of {id, name, zones, defzones, noreject, descr}.
   */
  static async listFirewallServices(settings) {
    const conn = await sshConnect(settings);
    try {
      const php = [
        'require "/etc/freepbx.conf";',
        '$fw=FreePBX::Create()->Firewall;',
        '$all=$fw->getServices();',
        '$ids=array_merge($all["core"],$all["extra"],$all["custom"]);',
        '$out=[];',
        'foreach($ids as $id){',
        '  $s=$fw->getService($id);',
        '  if(!$s) continue;',
        '  $out[]=["id"=>$id,"name"=>$s["name"],"zones"=>$s["zones"],"defzones"=>$s["defzones"],"noreject"=>isset($s["noreject"])?$s["noreject"]:false,"descr"=>strip_tags($s["descr"])];',
        '}',
        'echo json_encode($out);',
      ].join(' ');
      const { stdout, code } = await sshExec(conn, `php -r '${php}' 2>&1`, 15000);
      if (code !== 0 || !stdout.startsWith('[')) {
        throw new Error(stdout || 'Failed to list firewall services');
      }
      return JSON.parse(stdout);
    } finally {
      conn.end();
    }
  }

  /**
   * Update zone assignments for one or more firewall services, then apply iptables.
   * @param {object} services - e.g. {ssh: ["internal"], pjsip: ["external","internal","other"]}
   */
  static async updateFirewallServices(settings, services) {
    const conn = await sshConnect(settings);
    try {
      const lines = ['require "/etc/freepbx.conf";', '$fw=FreePBX::Create()->Firewall;'];
      for (const [svcId, zones] of Object.entries(services)) {
        const safeId = escapePhpDQ(svcId);
        const zoneArray = (zones || []).map(z => `"${escapePhpDQ(z)}"`).join(',');
        lines.push(`$fw->setConfig("${safeId}", [${zoneArray}], "servicesettings");`);
      }
      lines.push('$fw->startFirewall();');
      lines.push('echo "OK";');
      const php = lines.join(' ');
      const { stdout, code } = await sshExec(conn, `php -r '${php}' 2>&1`, 20000);
      if (code !== 0 || !(stdout || '').includes('OK')) {
        throw new Error(stdout || 'Failed to update firewall services');
      }
    } finally {
      conn.end();
    }
  }
}
