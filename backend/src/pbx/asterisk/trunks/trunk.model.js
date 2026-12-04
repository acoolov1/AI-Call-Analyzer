import { asteriskQuery, getAsteriskPool } from '../db.js';
import { encryptSecret, decryptSecret } from '../../../utils/crypto.js';

/**
 * Trunk model for the Asterisk integration — the provider (SIP) connection used for
 * external calling. Mirrors the FreePBX 17 / VitalPBX trunk object model, stored as clean
 * typed rows in the separate wisecall_asterisk DB, scoped by tenant_id (trunk names are
 * unique PER TENANT). auth_password is stored encrypted (aes-256-gcm).
 *
 * One row -> the PJSIP objects the generator emits (endpoint + aor [+ auth] [+ identify]
 * [+ registration]) exactly like FreePBX writes them on disk.
 */

const TRANSPORT_TOKENS = new Set(['udp', 'tcp', 'tls']);
const AUTH_MODES = new Set(['ip', 'userpass']);
const REGISTER_MODES = new Set(['none', 'send']);

const DEFAULT_CODECS = 'ulaw,alaw,gsm,g726,g722';

function normalizeTransport(value) {
  const t = String(value || '').trim().toLowerCase().replace(/^transport-/, '');
  return TRANSPORT_TOKENS.has(t) ? t : null;
}

function looksEncrypted(value) {
  if (typeof value !== 'string' || !value) return false;
  const parts = value.split(':');
  return parts.length === 3 && parts.every((p) => p && /^[A-Za-z0-9+/=_-]+$/.test(p));
}

function baseFields(row) {
  return {
    id: row.id,
    scope: row.scope || 'tenant',
    tenantId: row.tenant_id,
    serverId: row.server_id,
    name: row.name,
    tech: row.tech,
    sipServer: row.sip_server,
    sipServerPort: row.sip_server_port,
    authMode: row.auth_mode,
    authUsername: row.auth_username || '',
    register: row.register,
    fromDomain: row.from_domain || '',
    fromUser: row.from_user || '',
    matchHosts: row.match_hosts || '',
    codecs: row.codecs,
    transport: row.transport,
    expiration: row.expiration,
    qualifyFrequency: row.qualify_frequency,
    maxChannels: row.max_channels,
    outboundCid: row.outbound_cid || '',
    context: row.context || '',
    disabled: row.disabled,
    extra: row.extra || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Public shape: never exposes the stored secret, only whether one is set. */
function mapPublic(row) {
  if (!row) return null;
  return { ...baseFields(row), hasAuthPassword: Boolean(row.auth_password) };
}

/** Internal shape: includes the decrypted auth_password (for the generator / reveal). */
function mapInternal(row) {
  if (!row) return null;
  let secret = row.auth_password || '';
  if (secret && looksEncrypted(secret)) {
    try { secret = decryptSecret(secret); } catch { /* keep stored */ }
  }
  return { ...baseFields(row), authPassword: secret };
}

const SELECT = `
  SELECT id, scope, tenant_id, server_id, name, tech, sip_server, sip_server_port, auth_mode,
         auth_username, auth_password, register, from_domain, from_user, match_hosts, codecs,
         transport, expiration, qualify_frequency, max_channels, outbound_cid, context,
         disabled, extra, created_at, updated_at
  FROM trunks
`;

/** Normalize + validate a create/update input into DB column values. */
function toColumns(input, { partial = false } = {}) {
  const cols = {};
  const set = (k, v) => { cols[k] = v; };

  if (input.name !== undefined) set('name', String(input.name).trim());
  if (input.sipServer !== undefined) set('sip_server', String(input.sipServer).trim());
  if (input.sipServerPort !== undefined) set('sip_server_port', Number(input.sipServerPort) || 5060);
  if (input.authMode !== undefined) {
    const m = String(input.authMode).trim().toLowerCase();
    set('auth_mode', AUTH_MODES.has(m) ? m : 'ip');
  }
  if (input.authUsername !== undefined) set('auth_username', input.authUsername || null);
  if (input.register !== undefined) {
    const r = String(input.register).trim().toLowerCase();
    set('register', REGISTER_MODES.has(r) ? r : 'none');
  }
  if (input.fromDomain !== undefined) set('from_domain', input.fromDomain || null);
  if (input.fromUser !== undefined) set('from_user', input.fromUser || null);
  if (input.matchHosts !== undefined) set('match_hosts', input.matchHosts || null);
  if (input.codecs !== undefined) set('codecs', String(input.codecs || DEFAULT_CODECS).trim());
  if (input.transport !== undefined) set('transport', normalizeTransport(input.transport));
  if (input.expiration !== undefined) set('expiration', Number(input.expiration) || 300);
  if (input.qualifyFrequency !== undefined) set('qualify_frequency', Number(input.qualifyFrequency) || 60);
  if (input.maxChannels !== undefined) set('max_channels', input.maxChannels ? Number(input.maxChannels) : null);
  if (input.outboundCid !== undefined) set('outbound_cid', input.outboundCid || null);
  if (input.context !== undefined) set('context', input.context || null);
  if (input.disabled !== undefined) set('disabled', Boolean(input.disabled));
  if (input.extra !== undefined) set('extra', JSON.stringify(input.extra || {}));

  // Secret: only (re)write when explicitly provided; blanks out when auth_mode flips to ip.
  if (input.authPassword !== undefined) {
    set('auth_password', input.authPassword ? encryptSecret(String(input.authPassword)) : null);
  }

  if (!partial) {
    // Fill required defaults for a create.
    if (cols.tech === undefined) set('tech', 'pjsip');
    if (cols.codecs === undefined) set('codecs', DEFAULT_CODECS);
  }
  return cols;
}

export class AsteriskTrunk {
  static async listByTenant(tenantId) {
    const res = await asteriskQuery(`${SELECT} WHERE tenant_id = $1 ORDER BY name ASC`, [tenantId]);
    return res.rows.map(mapPublic);
  }

  /** With decrypted secrets, for the config generator. */
  static async listByTenantWithSecrets(tenantId) {
    const res = await asteriskQuery(`${SELECT} WHERE tenant_id = $1 ORDER BY name ASC`, [tenantId]);
    return res.rows.map(mapInternal);
  }

  static async getById(id) {
    const res = await asteriskQuery(`${SELECT} WHERE id = $1`, [id]);
    return res.rows.length ? mapPublic(res.rows[0]) : null;
  }

  static async getByIdInternal(id) {
    const res = await asteriskQuery(`${SELECT} WHERE id = $1`, [id]);
    return res.rows.length ? mapInternal(res.rows[0]) : null;
  }

  static async existsInTenant(tenantId, name) {
    const res = await asteriskQuery(
      `SELECT 1 FROM trunks WHERE tenant_id = $1 AND name = $2 LIMIT 1`,
      [tenantId, String(name)]
    );
    return res.rows.length > 0;
  }

  static async countByTenant(tenantId) {
    const res = await asteriskQuery(`SELECT COUNT(*)::int AS cnt FROM trunks WHERE tenant_id = $1`, [tenantId]);
    return res.rows[0].cnt;
  }

  // --- System (box-level) scope: shared trunks owned by a server, not a tenant. ---
  static async listBySystem(serverId) {
    const res = await asteriskQuery(
      `${SELECT} WHERE scope = 'system' AND server_id = $1 ORDER BY name ASC`,
      [serverId]
    );
    return res.rows.map(mapPublic);
  }

  static async listBySystemWithSecrets(serverId) {
    const res = await asteriskQuery(
      `${SELECT} WHERE scope = 'system' AND server_id = $1 ORDER BY name ASC`,
      [serverId]
    );
    return res.rows.map(mapInternal);
  }

  static async existsInSystem(serverId, name) {
    const res = await asteriskQuery(
      `SELECT 1 FROM trunks WHERE scope = 'system' AND server_id = $1 AND name = $2 LIMIT 1`,
      [serverId, String(name)]
    );
    return res.rows.length > 0;
  }

  static async countBySystem(serverId) {
    const res = await asteriskQuery(
      `SELECT COUNT(*)::int AS cnt FROM trunks WHERE scope = 'system' AND server_id = $1`,
      [serverId]
    );
    return res.rows[0].cnt;
  }

  /** Public shape for a set of SYSTEM trunk ids (used to resolve a tenant's connected trunks). */
  static async listSystemByIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const res = await asteriskQuery(
      `${SELECT} WHERE scope = 'system' AND id = ANY($1::uuid[]) ORDER BY name ASC`,
      [ids]
    );
    return res.rows.map(mapPublic);
  }

  static async create(input) {
    const cols = toColumns(input, { partial: false });
    // Scope + ownership are set explicitly (never via toColumns): a trunk is either a
    // tenant trunk (tenant_id) or a system trunk (server_id), enforced by trunks_scope_chk.
    if (input.scope === 'system') {
      cols.scope = 'system';
      cols.server_id = input.serverId;
      cols.tenant_id = null;
    } else {
      cols.scope = 'tenant';
      cols.tenant_id = input.tenantId;
      cols.server_id = null;
    }
    const keys = Object.keys(cols);
    const placeholders = keys.map((_, i) => `$${i + 1}`);
    const values = keys.map((k) => cols[k]);
    const pool = getAsteriskPool();
    const client = await pool.connect();
    try {
      const res = await client.query(
        `INSERT INTO trunks (${keys.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING id`,
        values
      );
      return AsteriskTrunk.getById(res.rows[0].id);
    } finally {
      client.release();
    }
  }

  static async update(id, input) {
    const cols = toColumns(input, { partial: true });
    const keys = Object.keys(cols);
    if (!keys.length) return AsteriskTrunk.getById(id);
    const sets = keys.map((k, i) => `${k} = $${i + 1}`);
    const values = keys.map((k) => cols[k]);
    values.push(id);
    await asteriskQuery(
      `UPDATE trunks SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${values.length}`,
      values
    );
    return AsteriskTrunk.getById(id);
  }

  static async remove(id) {
    await asteriskQuery(`DELETE FROM trunks WHERE id = $1`, [id]);
  }
}
