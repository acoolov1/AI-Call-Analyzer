import axios from 'axios';
import https from 'node:https';

/**
 * ARI (Asterisk REST Interface) client. Uses GET /ari/asterisk/info as a
 * reachability + version probe. The server record must have its ari_password DECRYPTED.
 *
 * Transport:
 *   - When the box has an active Let's Encrypt cert (tls_status === 'active'), we talk to
 *     ARI over trusted TLS at https://<tls_fqdn>:8089 — the cert's name matches the FQDN,
 *     so strict validation (rejectUnauthorized) authenticates the server and protects the
 *     ARI credentials in transit.
 *   - Otherwise we fall back to plaintext http on the configured ARI port (8088).
 */

const ARI_TLS_PORT = 8089; // Asterisk HTTP server's TLS listener (shared with WSS).

export async function ariInfo(server, timeoutMs = 8000) {
  const username = server.ari_username;
  const password = server.ari_password;
  if (!username || !password) {
    return { ok: false, error: 'ARI credentials not configured' };
  }

  const useTls = server.tls_status === 'active' && Boolean(server.tls_fqdn);
  const host = useTls ? server.tls_fqdn : (server.ami_host || server.ssh_host);
  const port = useTls ? ARI_TLS_PORT : (Number(server.ari_port) || 8088);
  const proto = useTls ? 'https' : 'http';

  try {
    const { data } = await axios.get(`${proto}://${host}:${port}/ari/asterisk/info`, {
      auth: { username, password },
      timeout: timeoutMs,
      ...(useTls
        ? { httpsAgent: new https.Agent({ rejectUnauthorized: true, servername: server.tls_fqdn }) }
        : {}),
    });
    return {
      ok: true,
      secure: useTls,
      version: data?.system?.version || data?.build?.version || null,
      info: data,
    };
  } catch (error) {
    const status = error.response?.status;
    return { ok: false, error: status ? `ARI HTTP ${status}` : error.message };
  }
}
