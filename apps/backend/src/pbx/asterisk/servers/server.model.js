import { asteriskQuery } from '../db.js';
import { encryptSecret, decryptSecret } from '../../../utils/crypto.ts';
import { sipSettings, toStoredSipSettings } from './sip-settings.js';

const SECRET_FIELDS = ['ssh_private_key', 'ssh_passphrase', 'ami_secret', 'ari_password'];

function looksEncrypted(value) {
  if (typeof value !== 'string' || !value) return false;
  const parts = value.split(':');
  return parts.length === 3 && parts.every((p) => p && /^[A-Za-z0-9+/=_-]+$/.test(p));
}

function decryptRow(row) {
  if (!row) return row;
  const out = { ...row };
  for (const field of SECRET_FIELDS) {
    if (out[field] && looksEncrypted(out[field])) {
      try { out[field] = decryptSecret(out[field]); } catch { /* keep stored */ }
    }
  }
  return out;
}

/** Public shape for the API: secrets replaced by has* booleans. */
function toPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    sshHost: row.ssh_host,
    sshPort: row.ssh_port,
    sshUsername: row.ssh_username,
    hasSshPrivateKey: Boolean(row.ssh_private_key),
    hasSshPassphrase: Boolean(row.ssh_passphrase),
    amiHost: row.ami_host,
    amiPort: row.ami_port,
    amiUsername: row.ami_username,
    hasAmiSecret: Boolean(row.ami_secret),
    ariPort: row.ari_port,
    ariUsername: row.ari_username,
    hasAriPassword: Boolean(row.ari_password),
    baseDomain: row.base_domain,
    asteriskVersion: row.asterisk_version,
    targetVersion: row.target_version,
    maxTenants: row.max_tenants,
    status: row.status,
    tlsFqdn: row.tls_fqdn || null,
    tlsStatus: row.tls_status || 'none',
    tlsIssuedAt: row.tls_issued_at || null,
    tlsExpiresAt: row.tls_expires_at || null,
    tlsLastError: row.tls_last_error || null,
    lastHealth: row.last_health || {},
    lastHealthAt: row.last_health_at,
    provisionedAt: row.provisioned_at || null,
    logAlertBytes: row.log_alert_bytes != null ? Number(row.log_alert_bytes) : null,
    sipSettings: sipSettings(row.sip_settings),
    acceptsSignups: row.accepts_signups === true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const COLUMNS = `id, name, ssh_host, ssh_port, ssh_username, ssh_private_key, ssh_passphrase,
  ami_host, ami_port, ami_username, ami_secret, ari_port, ari_username, ari_password,
  base_domain, asterisk_version, target_version, max_tenants, status,
  tls_fqdn, tls_status, tls_issued_at, tls_expires_at, tls_last_error,
  last_health, last_health_at, provisioned_at, log_alert_bytes, accepts_signups, sip_settings, created_at, updated_at`;

export class AsteriskServer {
  static async list() {
    const res = await asteriskQuery(`SELECT ${COLUMNS} FROM servers ORDER BY created_at ASC`);
    return res.rows.map(toPublic);
  }

  /** List with current tenant counts (for the Servers tab + placement). */
  static async listWithCounts() {
    const res = await asteriskQuery(
      `SELECT s.*, COALESCE(t.cnt, 0)::int AS tenant_count
       FROM servers s
       LEFT JOIN (
         SELECT server_id, COUNT(*) AS cnt FROM tenants
         WHERE status <> 'disabled' GROUP BY server_id
       ) t ON t.server_id = s.id
       ORDER BY s.created_at ASC`
    );
    return res.rows.map((row) => ({ ...toPublic(row), tenantCount: row.tenant_count }));
  }

  static async getById(id) {
    const res = await asteriskQuery(`SELECT ${COLUMNS} FROM servers WHERE id = $1`, [id]);
    return res.rows.length ? toPublic(res.rows[0]) : null;
  }

  /** Internal: decrypted row for making SSH/AMI/ARI connections. */
  static async getByIdWithSecrets(id) {
    const res = await asteriskQuery(`SELECT ${COLUMNS} FROM servers WHERE id = $1`, [id]);
    return res.rows.length ? decryptRow(res.rows[0]) : null;
  }

  static async create(input) {
    const res = await asteriskQuery(
      `INSERT INTO servers
        (name, ssh_host, ssh_port, ssh_username, ssh_private_key, ssh_passphrase,
         ami_host, ami_port, ami_username, ami_secret, ari_port, ari_username, ari_password,
         base_domain, target_version, max_tenants)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING ${COLUMNS}`,
      [
        input.name,
        input.sshHost,
        Number(input.sshPort) || 22,
        input.sshUsername || 'root',
        input.sshPrivateKey ? encryptSecret(input.sshPrivateKey) : null,
        input.sshPassphrase ? encryptSecret(input.sshPassphrase) : null,
        input.amiHost || null,
        Number(input.amiPort) || 5038,
        input.amiUsername || null,
        input.amiSecret ? encryptSecret(input.amiSecret) : null,
        Number(input.ariPort) || 8088,
        input.ariUsername || null,
        input.ariPassword ? encryptSecret(input.ariPassword) : null,
        input.baseDomain,
        input.targetVersion || '22',
        Number(input.maxTenants) || 50,
      ]
    );
    return toPublic(res.rows[0]);
  }

  /**
   * Partial update. Secret fields are only overwritten when a non-empty value is
   * provided (blank/undefined preserves the stored secret).
   */
  static async update(id, patch) {
    const current = await asteriskQuery(`SELECT ${COLUMNS} FROM servers WHERE id = $1`, [id]);
    if (!current.rows.length) return null;
    const row = current.rows[0];

    const resolveSecret = (incoming, stored) => {
      if (typeof incoming === 'string' && incoming.length > 0) return encryptSecret(incoming);
      return stored; // already-encrypted stored value (or null)
    };

    const next = {
      name: patch.name ?? row.name,
      ssh_host: patch.sshHost ?? row.ssh_host,
      ssh_port: patch.sshPort !== undefined ? Number(patch.sshPort) || 22 : row.ssh_port,
      ssh_username: patch.sshUsername ?? row.ssh_username,
      ssh_private_key: resolveSecret(patch.sshPrivateKey, row.ssh_private_key),
      ssh_passphrase: resolveSecret(patch.sshPassphrase, row.ssh_passphrase),
      ami_host: patch.amiHost !== undefined ? (patch.amiHost || null) : row.ami_host,
      ami_port: patch.amiPort !== undefined ? Number(patch.amiPort) || 5038 : row.ami_port,
      ami_username: patch.amiUsername !== undefined ? (patch.amiUsername || null) : row.ami_username,
      ami_secret: resolveSecret(patch.amiSecret, row.ami_secret),
      ari_port: patch.ariPort !== undefined ? Number(patch.ariPort) || 8088 : row.ari_port,
      ari_username: patch.ariUsername !== undefined ? (patch.ariUsername || null) : row.ari_username,
      ari_password: resolveSecret(patch.ariPassword, row.ari_password),
      base_domain: patch.baseDomain ?? row.base_domain,
      target_version: patch.targetVersion ?? row.target_version,
      max_tenants: patch.maxTenants !== undefined ? Number(patch.maxTenants) || 50 : row.max_tenants,
    };

    const res = await asteriskQuery(
      `UPDATE servers SET
         name=$2, ssh_host=$3, ssh_port=$4, ssh_username=$5, ssh_private_key=$6, ssh_passphrase=$7,
         ami_host=$8, ami_port=$9, ami_username=$10, ami_secret=$11,
         ari_port=$12, ari_username=$13, ari_password=$14,
         base_domain=$15, target_version=$16, max_tenants=$17, updated_at=NOW()
       WHERE id=$1
       RETURNING ${COLUMNS}`,
      [
        id, next.name, next.ssh_host, next.ssh_port, next.ssh_username, next.ssh_private_key,
        next.ssh_passphrase, next.ami_host, next.ami_port, next.ami_username, next.ami_secret,
        next.ari_port, next.ari_username, next.ari_password, next.base_domain,
        next.target_version, next.max_tenants,
      ]
    );
    return toPublic(res.rows[0]);
  }

  static async setStatus(id, status) {
    await asteriskQuery(`UPDATE servers SET status=$2, updated_at=NOW() WHERE id=$1`, [id, status]);
  }

  /** Set the per-server Logs alert threshold (bytes); null resets to the app default. */
  static async setLogAlertBytes(id, bytes) {
    const res = await asteriskQuery(
      `UPDATE servers SET log_alert_bytes=$2, updated_at=NOW() WHERE id=$1 RETURNING ${COLUMNS}`,
      [id, bytes == null ? null : Math.round(Number(bytes))]
    );
    return res.rows.length ? toPublic(res.rows[0]) : null;
  }

  /** Save the server's SIP settings (validated, camelCase). */
  static async setSipSettings(id, settings) {
    const res = await asteriskQuery(
      `UPDATE servers SET sip_settings=$2, updated_at=NOW() WHERE id=$1 RETURNING ${COLUMNS}`,
      [id, JSON.stringify(toStoredSipSettings(settings))]
    );
    return res.rows.length ? toPublic(res.rows[0]) : null;
  }

  /** Mark whether new self-service sign-ups may be placed on this server. */
  static async setAcceptsSignups(id, enabled) {
    const res = await asteriskQuery(
      `UPDATE servers SET accepts_signups=$2, updated_at=NOW() WHERE id=$1 RETURNING ${COLUMNS}`,
      [id, Boolean(enabled)]
    );
    return res.rows.length ? toPublic(res.rows[0]) : null;
  }

  /**
   * Persist TLS certificate state after a Let's Encrypt issue attempt.
   * Pass { fqdn, status, issuedAt, expiresAt, lastError }; omitted fields are preserved
   * except lastError, which is always set (pass null to clear it on success).
   */
  static async setTls(id, { fqdn, status, issuedAt, expiresAt, lastError } = {}) {
    const res = await asteriskQuery(
      `UPDATE servers SET
         tls_fqdn       = COALESCE($2, tls_fqdn),
         tls_status     = COALESCE($3, tls_status),
         tls_issued_at  = COALESCE($4, tls_issued_at),
         tls_expires_at = COALESCE($5, tls_expires_at),
         tls_last_error = $6,
         updated_at     = NOW()
       WHERE id = $1
       RETURNING ${COLUMNS}`,
      [id, fqdn || null, status || null, issuedAt || null, expiresAt || null, lastError ?? null]
    );
    return res.rows.length ? toPublic(res.rows[0]) : null;
  }

  static async setHealth(id, { status, lastHealth, asteriskVersion }) {
    await asteriskQuery(
      `UPDATE servers
       SET status = COALESCE($2, status),
           last_health = $3::jsonb,
           last_health_at = NOW(),
           asterisk_version = COALESCE($4, asterisk_version),
           updated_at = NOW()
       WHERE id = $1`,
      [id, status || null, JSON.stringify(lastHealth || {}), asteriskVersion || null]
    );
  }

  /**
   * Merge a provisioning progress object into last_health.provision and optionally
   * override status (e.g. 'provisioning' | 'online' | 'offline'). Uses jsonb_set so
   * the rest of last_health (the health-check snapshot) is preserved.
   */
  static async markProvisioned(id) {
    await asteriskQuery('UPDATE servers SET provisioned_at = NOW(), updated_at = NOW() WHERE id = $1', [id]);
  }

  static async setProvisionProgress(id, provision, statusOverride) {
    await asteriskQuery(
      `UPDATE servers
       SET last_health = jsonb_set(
             COALESCE(last_health, '{}'::jsonb),
             '{provision}',
             $2::jsonb,
             true
           ),
           last_health_at = NOW(),
           status = COALESCE($3, status),
           updated_at = NOW()
       WHERE id = $1`,
      [id, JSON.stringify(provision || {}), statusOverride || null]
    );
  }

  static async remove(id) {
    await asteriskQuery(`DELETE FROM servers WHERE id = $1`, [id]);
  }
}
