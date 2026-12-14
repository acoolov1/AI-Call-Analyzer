import dns from 'node:dns/promises';
import { AsteriskServer } from './server.model.js';
import { execOnce } from '../connection/ssh.client.js';
import { getVersionProfile } from '../version-profiles/index.js';
import { checkServerHealth } from './health.service.js';
import { config } from '../../../config/env.ts';
import { logger } from '../../../utils/logger.ts';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';

// A single DNS label (no dots) in front of the base domain, e.g. "node1".
const LABEL_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validate a requested node FQDN: it must be a single label under the server's base
 * domain (so one wildcard can later cover it) and a syntactically valid hostname.
 * Returns the normalised lowercase FQDN.
 */
export function validateNodeFqdn(fqdn, baseDomain) {
  const f = String(fqdn || '').trim().toLowerCase().replace(/\.$/, '');
  const base = String(baseDomain || '').trim().toLowerCase();
  if (!f) throw new BadRequestError('A node FQDN is required.');
  if (!base || !f.endsWith(`.${base}`)) {
    throw new BadRequestError(`FQDN must be a hostname under ${base || 'the server base domain'} (e.g. node1.${base}).`);
  }
  const label = f.slice(0, -(base.length + 1));
  if (!LABEL_RE.test(label) || label.includes('.')) {
    throw new BadRequestError(`FQDN must be a single label under ${base} (e.g. node1.${base}), not ${f}.`);
  }
  return f;
}

async function loadServer(serverId) {
  const server = await AsteriskServer.getByIdWithSecrets(serverId);
  if (!server) throw new NotFoundError('Asterisk server');
  return server;
}

/**
 * Resolve the node FQDN and confirm it points at this box's SSH host (the public IP).
 * Drives the UI "Verify DNS" gate so HTTP-01 doesn't run before DNS has propagated.
 */
export async function verifyServerDns(serverId, fqdn) {
  const server = await loadServer(serverId);
  const normalized = validateNodeFqdn(fqdn, server.base_domain);
  const expectedIp = server.ssh_host;

  let resolvedIps = [];
  let resolveError = null;
  try {
    resolvedIps = await dns.resolve4(normalized);
  } catch (err) {
    resolveError = err.code || err.message;
  }

  const matches = resolvedIps.includes(expectedIp);
  return {
    fqdn: normalized,
    expectedIp,
    resolvedIps,
    matches,
    error: resolveError,
  };
}

/** Build the remote root-shell script that installs certbot, issues + installs the cert. */
function buildIssueScript({ fqdn, email, etc, runUser }) {
  const keydir = `${etc}/keys`;
  return `set -e
export DEBIAN_FRONTEND=noninteractive
FQDN=${JSON.stringify(fqdn)}
EMAIL=${JSON.stringify(email)}
KEYDIR=${JSON.stringify(keydir)}
RUN_USER=${JSON.stringify(runUser)}

command -v certbot >/dev/null 2>&1 || { apt-get update -y >/dev/null 2>&1; apt-get install -y certbot >/dev/null 2>&1; }

# HTTP-01 needs port 80 reachable from the internet (certbot --standalone binds it).
if command -v ufw >/dev/null 2>&1; then ufw allow 80/tcp >/dev/null 2>&1 || true; fi

install -d "$KEYDIR" /etc/letsencrypt/renewal-hooks/deploy

# Deploy hook: on issue AND every future renewal, copy the LE cert into Asterisk's
# shared key paths and reload so ARI/WSS/TLS-SIP pick it up.
cat > /etc/letsencrypt/renewal-hooks/deploy/wisecall-asterisk.sh <<HOOK
#!/usr/bin/env bash
set -e
SRC="\\\${RENEWED_LINEAGE:-/etc/letsencrypt/live/$FQDN}"
cp "\\\$SRC/fullchain.pem" "$KEYDIR/wildcard.crt"
cp "\\\$SRC/privkey.pem" "$KEYDIR/wildcard.key"
chown "$RUN_USER":"$RUN_USER" "$KEYDIR/wildcard.crt" "$KEYDIR/wildcard.key" || true
chmod 640 "$KEYDIR/wildcard.key" || true
asterisk -rx "core reload" >/dev/null 2>&1 || true
HOOK
chmod +x /etc/letsencrypt/renewal-hooks/deploy/wisecall-asterisk.sh

certbot certonly --standalone --non-interactive --agree-tos --preferred-challenges http \\
  -m "$EMAIL" -d "$FQDN" --keep-until-expiring \\
  --deploy-hook /etc/letsencrypt/renewal-hooks/deploy/wisecall-asterisk.sh 2>&1

# Initial issuance doesn't always fire the deploy hook — run it explicitly.
RENEWED_LINEAGE="/etc/letsencrypt/live/$FQDN" /etc/letsencrypt/renewal-hooks/deploy/wisecall-asterisk.sh

echo "WISECALL_CERT_ENDDATE=$(openssl x509 -enddate -noout -in "$KEYDIR/wildcard.crt" | cut -d= -f2)"
echo "WISECALL_CERT_OK=1"`;
}

/**
 * Issue (or renew) a real Let's Encrypt cert for the node FQDN via HTTP-01, install it
 * into the box, reload Asterisk, and record TLS state. After success ARI is served over
 * trusted TLS at https://<fqdn>:<WSS port>. Re-runs a fresh health check so the UI updates.
 */
export async function issueCertificate(serverId, { fqdn, email } = {}) {
  const server = await loadServer(serverId);
  const normalized = validateNodeFqdn(fqdn, server.base_domain);
  const contactEmail = (email || config.asterisk.letsencryptEmail || '').trim();
  if (!EMAIL_RE.test(contactEmail)) {
    throw new BadRequestError('A valid contact email is required for Let\'s Encrypt.');
  }

  // Guard: don't attempt issuance until DNS points at this box (HTTP-01 would fail).
  const verify = await verifyServerDns(serverId, normalized);
  if (!verify.matches) {
    throw new BadRequestError(
      `${normalized} does not resolve to ${verify.expectedIp} yet` +
      (verify.resolvedIps.length ? ` (currently ${verify.resolvedIps.join(', ')})` : ' (no A record found)') +
      '. Add the A record and wait for DNS to propagate, then try again.'
    );
  }

  const profile = getVersionProfile(server.target_version);
  const script = buildIssueScript({
    fqdn: normalized,
    email: contactEmail,
    etc: profile.paths.etc,
    runUser: profile.paths.runUser,
  });

  logger.info({ serverId, fqdn: normalized }, 'Issuing Let\'s Encrypt certificate');
  let result;
  try {
    result = await execOnce(server, script, 180000);
  } catch (err) {
    await AsteriskServer.setTls(serverId, { fqdn: normalized, status: 'error', lastError: err.message });
    throw new BadRequestError(`Certificate issuance failed: ${err.message}`);
  }

  const output = `${result.stdout}\n${result.stderr}`.trim();
  if (result.code !== 0 || !/WISECALL_CERT_OK=1/.test(output)) {
    const tail = output.split('\n').slice(-6).join('\n');
    await AsteriskServer.setTls(serverId, { fqdn: normalized, status: 'error', lastError: tail || 'certbot failed' });
    throw new BadRequestError(`Certificate issuance failed:\n${tail || 'certbot failed'}`);
  }

  const m = output.match(/WISECALL_CERT_ENDDATE=(.+)/);
  const expiresAt = m ? new Date(m[1].trim()) : null;
  const updated = await AsteriskServer.setTls(serverId, {
    fqdn: normalized,
    status: 'active',
    issuedAt: new Date(),
    expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null,
    lastError: null,
  });

  // Refresh health so ARI (now over TLS) re-probes and the dots update.
  let health = null;
  try {
    health = await checkServerHealth(serverId);
  } catch (err) {
    logger.warn({ serverId, error: err.message }, 'Health refresh after cert issue failed');
  }

  logger.info({ serverId, fqdn: normalized, expiresAt }, 'Certificate issued + installed');
  return { server: updated, health };
}
