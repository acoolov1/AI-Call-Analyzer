import { execOnce, putFile } from './connection/ssh.client.js';
import { getVersionProfile } from './version-profiles/index.js';

/**
 * "Apply config" layer — the Asterisk analogue of FreePBX `fwconsole reload` /
 * VitalPBX apply. DB is the source of truth; we generate files, push them via SFTP
 * into the VitalPBX-style /etc/asterisk/wisecall/<tenant>/ tree, make sure the stock
 * config includes our tree, then ask Asterisk to reload.
 *
 * On-server layout (per profile.paths.wisecallRoot, default /etc/asterisk/wisecall):
 *   /etc/asterisk/wisecall/<tenantIdTag>/pjsip.conf
 *   /etc/asterisk/wisecall/<tenantIdTag>/extensions.conf
 *   /etc/asterisk/wisecall/includes/pjsip.inc        (#includes every tenant pjsip)
 *   /etc/asterisk/wisecall/includes/extensions.inc   (#includes every tenant dialplan)
 * and a single line in stock /etc/asterisk/pjsip.conf / extensions.conf:
 *   #include "wisecall/includes/pjsip.inc"
 */

export function tenantDir(profile, tenant) {
  return `${profile.paths.wisecallRoot}/${tenant.tenantIdTag}`;
}

/**
 * Box-level folder for shared "system" trunks. A sibling of the per-tenant dirs; the leading
 * underscore keeps it from ever colliding with a tenant tag (tags are "t<code>"). It is
 * auto-included by the existing `wisecall/*\/pjsip.trunks.conf` / `extensions.trunks.conf`
 * globs in ensureIncludeChain, so no include-chain change is needed.
 */
export function systemDir(profile) {
  return `${profile.paths.wisecallRoot}/_system`;
}

/**
 * Build the baseline per-tenant config skeleton. Phase 1 emits placeholder sections
 * (no extensions yet — those arrive in Phase 2) so the include chain is valid and
 * reloads cleanly.
 */
export function buildTenantSkeleton(profile, tenant) {
  const dir = tenantDir(profile, tenant);
  const header = `; Managed by wisecall. Do not edit by hand.\n; Tenant ${tenant.tenantIdTag} (${tenant.domain})\n`;
  return [
    {
      path: `${dir}/pjsip.conf`,
      content: `${header}; PJSIP endpoints/auths/aors for this tenant are generated here in Phase 2.\n`,
    },
    {
      path: `${dir}/extensions.conf`,
      content: `${header}[${tenant.contextPrefix}internal]\n; Dialplan for this tenant is generated here in Phase 2.\n`,
    },
  ];
}

async function readRemote(server, path) {
  const res = await execOnce(server, `cat ${path} 2>/dev/null || true`);
  return res.stdout || '';
}

/** Ensure the wisecall include tree exists and the stock configs reference it. */
export async function ensureIncludeChain(server, profile) {
  const root = profile.paths.wisecallRoot;
  const includesDir = `${root}/includes`;
  await execOnce(server, `mkdir -p ${includesDir} && chown -R ${profile.paths.runUser}:${profile.paths.runUser} ${root} || true`);

  // Aggregate include files that #include each tenant's files via glob.
  // IMPORTANT: pjsip.inc must also pull in the shared transports.conf (written by
  // provisioning). Regenerating this file without that line silently drops every
  // PJSIP transport (no SIP/WSS), so keep it in lockstep with bootstrap.sh.
  //
  // FreePBX-style object-type split: auth, then aor, then endpoint (endpoints reference
  // the auth/aor by name; PJSIP resolves across files regardless of order, but we keep
  // the conventional order for readability). The legacy single-file "pjsip.conf" glob is
  // also kept so pre-generator tenant skeletons (comment-only placeholders) stay valid.
  const pjsipInc =
    '; Managed by wisecall.\n' +
    '#include "wisecall/includes/transports.conf"\n' +
    '#include "wisecall/*/pjsip.conf"\n' +
    '#include "wisecall/*/pjsip.auth.conf"\n' +
    '#include "wisecall/*/pjsip.aor.conf"\n' +
    '#include "wisecall/*/pjsip.endpoint.conf"\n' +
    '#include "wisecall/*/pjsip.trunks.conf"\n';
  await putFile(server, `${includesDir}/pjsip.inc`, pjsipInc);
  await putFile(
    server,
    `${includesDir}/extensions.inc`,
    '; Managed by wisecall.\n' +
      '#include "wisecall/*/extensions.conf"\n' +
      '#include "wisecall/*/extensions.trunks.conf"\n' +
      '#include "wisecall/*/extensions.routing.conf"\n' +
      '#include "wisecall/*/extensions.inbound.conf"\n'
  );
  await putFile(server, `${includesDir}/voicemail.inc`, `; Managed by wisecall.\n#include "wisecall/*/voicemail.conf"\n`);

  const stockPjsip = `${profile.paths.etc}/pjsip.conf`;
  const stockExt = `${profile.paths.etc}/extensions.conf`;
  const stockVm = `${profile.paths.etc}/voicemail.conf`;
  const pjsipInclude = '#include "wisecall/includes/pjsip.inc"';
  const extInclude = '#include "wisecall/includes/extensions.inc"';
  const vmInclude = '#include "wisecall/includes/voicemail.inc"';

  const pjsipContent = await readRemote(server, stockPjsip);
  if (!pjsipContent.includes(pjsipInclude)) {
    await execOnce(server, `printf '\\n%s\\n' '${pjsipInclude}' >> ${stockPjsip}`);
  }
  const extContent = await readRemote(server, stockExt);
  if (!extContent.includes(extInclude)) {
    await execOnce(server, `printf '\\n%s\\n' '${extInclude}' >> ${stockExt}`);
  }
  const vmContent = await readRemote(server, stockVm);
  if (!vmContent.includes(vmInclude)) {
    await execOnce(server, `printf '\\n%s\\n' '${vmInclude}' >> ${stockVm}`);
  }
}

/** Reload the relevant Asterisk subsystems (dialplan + PJSIP + voicemail). */
export async function reloadAsterisk(server) {
  const res = await execOnce(
    server,
    `asterisk -rx "dialplan reload" && asterisk -rx "pjsip reload" && asterisk -rx "voicemail reload"`
  );
  return res;
}

/**
 * Apply a single tenant's config: push skeleton -> ensure includes -> reload.
 * Used by provisioning and by future "Apply Config" (save button) flows.
 */
export async function applyTenant(serverWithSecrets, tenant) {
  const profile = getVersionProfile(serverWithSecrets.asterisk_version || serverWithSecrets.target_version);
  const files = buildTenantSkeleton(profile, tenant);
  for (const file of files) {
    await putFile(serverWithSecrets, file.path, file.content);
  }
  await ensureIncludeChain(serverWithSecrets, profile);
  return reloadAsterisk(serverWithSecrets);
}

/** Remove a tenant's config tree and reload. */
export async function removeTenantConfig(serverWithSecrets, tenant) {
  const profile = getVersionProfile(serverWithSecrets.asterisk_version || serverWithSecrets.target_version);
  const dir = tenantDir(profile, tenant);
  // Guard against empty tenant dir blowing away the root.
  if (tenant.tenantIdTag) {
    await execOnce(serverWithSecrets, `rm -rf ${dir}`);
  }
  return reloadAsterisk(serverWithSecrets);
}
