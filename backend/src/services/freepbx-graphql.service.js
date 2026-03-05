import { logger } from '../utils/logger.js';

const TOKEN_CACHE = new Map();
const TOKEN_MARGIN_MS = 120_000;

function buildBaseUrl(settings) {
  const protocol = settings.graphql_tls === true ? 'https' : 'http';
  const host = settings.graphql_host || settings.ssh_host || settings.host || '';
  if (!host) throw new Error('No FreePBX host configured for GraphQL API');
  const port = settings.graphql_port ? `:${settings.graphql_port}` : '';
  return `${protocol}://${host}${port}`;
}

function cacheKey(settings) {
  const host = settings.graphql_host || settings.ssh_host || settings.host || '';
  return `${host}:${settings.graphql_client_id || ''}`;
}

export class FreepbxGraphqlService {
  static async getToken(settings) {
    const key = cacheKey(settings);
    const cached = TOKEN_CACHE.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.accessToken;
    }

    const clientId = settings.graphql_client_id;
    const clientSecret = settings.graphql_client_secret;
    if (!clientId || !clientSecret) {
      throw new Error('GraphQL API credentials (Client ID and Secret) are not configured');
    }

    const base = buildBaseUrl(settings);
    const tokenUrl = `${base}/admin/api/api/token`;

    const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials&scope=gql:core+gql:framework',
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GraphQL token request failed (${res.status}): ${text}`);
    }

    const data = await res.json();
    if (!data.access_token) {
      throw new Error('GraphQL token response missing access_token');
    }

    const expiresIn = (data.expires_in || 3600) * 1000;
    TOKEN_CACHE.set(key, {
      accessToken: data.access_token,
      expiresAt: Date.now() + expiresIn - TOKEN_MARGIN_MS,
    });

    return data.access_token;
  }

  static async gqlRequest(settings, query, variables) {
    const token = await this.getToken(settings);
    const base = buildBaseUrl(settings);
    const gqlUrl = `${base}/admin/api/api/gql`;

    const body = { query };
    if (variables) body.variables = variables;

    const res = await fetch(gqlUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GraphQL request failed (${res.status}): ${text}`);
    }

    const data = await res.json();
    if (data.errors && data.errors.length > 0) {
      const msg = data.errors.map(e => e.message).join('; ');
      throw new Error(`GraphQL error: ${msg}`);
    }

    return data.data;
  }

  static async fetchAllExtensions(settings) {
    const query = `query {
      fetchAllExtensions {
        status
        message
        totalCount
        extension {
          extensionId
          user {
            name
            outboundCid
            voicemail
            password
            extPassword
          }
          coreDevice {
            deviceId
            dial
            devicetype
            description
            emergencyCid
            tech
          }
        }
      }
    }`;

    const data = await this.gqlRequest(settings, query);
    const result = data?.fetchAllExtensions;

    if (!result?.status) {
      throw new Error(result?.message || 'Failed to fetch extensions');
    }

    return {
      totalCount: result.totalCount || 0,
      extensions: (result.extension || []).map(ext => ({
        extensionId: ext.extensionId,
        name: ext.user?.name || ext.coreDevice?.description || null,
        outboundCid: ext.user?.outboundCid || '',
        vmEnabled: ext.user?.voicemail !== 'novm',
        vmPassword: ext.user?.password || '',
        extPassword: ext.user?.extPassword || '',
        tech: ext.coreDevice?.tech || 'pjsip',
        dial: ext.coreDevice?.dial || '',
      })),
    };
  }

  static async fetchExtension(settings, extensionId) {
    const query = `query {
      fetchExtension(extensionId: "${extensionId}") {
        status
        message
        extensionId
        user {
          name
          outboundCid
          voicemail
          password
          extPassword
        }
        coreDevice {
          deviceId
          dial
          devicetype
          description
          emergencyCid
          tech
        }
      }
    }`;

    const data = await this.gqlRequest(settings, query);
    const result = data?.fetchExtension;

    if (!result?.status) {
      throw new Error(result?.message || 'Extension not found');
    }

    return {
      extensionId: result.extensionId,
      name: result.user?.name || result.coreDevice?.description || null,
      outboundCid: result.user?.outboundCid || '',
      voicemail: result.user?.voicemail || '',
      vmEnabled: result.user?.voicemail !== 'novm',
      vmPassword: result.user?.password || '',
      extPassword: result.user?.extPassword || '',
      tech: result.coreDevice?.tech || 'pjsip',
      dial: result.coreDevice?.dial || '',
    };
  }

  static async addExtension(settings, params) {
    const {
      extensionId,
      name,
      outboundCid,
      email,
      vmEnable,
      vmPassword,
    } = params;

    const inputParts = [
      `extensionId: "${escapeGql(extensionId)}"`,
      `name: "${escapeGql(name)}"`,
      `callerID: "${escapeGql(name)}"`,
      `tech: "pjsip"`,
    ];

    if (outboundCid) inputParts.push(`outboundCid: "${escapeGql(outboundCid)}"`);
    inputParts.push(`email: "${escapeGql(email || '')}"`);

    if (vmEnable === false) {
      inputParts.push('vmEnable: false');
    } else {
      inputParts.push('vmEnable: true');
      if (vmPassword) inputParts.push(`vmPassword: "${escapeGql(vmPassword)}"`);
    }

    const mutation = `mutation {
      addExtension(input: { ${inputParts.join(', ')} }) {
        status
        message
      }
    }`;

    const data = await this.gqlRequest(settings, mutation);
    const result = data?.addExtension;

    if (!result?.status) {
      throw new Error(result?.message || 'Failed to create extension');
    }

    logger.info({ extensionId, name }, 'Created FreePBX extension via GraphQL');
    return result;
  }

  static async updateExtension(settings, params) {
    const {
      extensionId,
      name,
      extPassword,
      outboundCid,
      vmEnable,
      vmPassword,
    } = params;

    const inputParts = [`extensionId: "${escapeGql(extensionId)}"`];

    // IMPORTANT: Only send fields that are explicitly provided.
    // Sending name: "" can unintentionally wipe an extension's display name.
    if (name !== undefined) inputParts.push(`name: "${escapeGql(name)}"`);
    if (extPassword) inputParts.push(`extPassword: "${escapeGql(extPassword)}"`);
    if (outboundCid !== undefined) inputParts.push(`outboundCid: "${escapeGql(outboundCid || '')}"`);
    if (vmEnable !== undefined) inputParts.push(`vmEnable: ${vmEnable ? 'true' : 'false'}`);
    if (vmPassword) inputParts.push(`vmPassword: "${escapeGql(vmPassword)}"`);

    const mutation = `mutation {
      updateExtension(input: { ${inputParts.join(', ')} }) {
        status
        message
      }
    }`;

    const data = await this.gqlRequest(settings, mutation);
    const result = data?.updateExtension;

    if (!result?.status) {
      throw new Error(result?.message || 'Failed to update extension');
    }

    logger.info({ extensionId }, 'Updated FreePBX extension via GraphQL');
    return result;
  }

  static async deleteExtension(settings, extensionId) {
    const mutation = `mutation {
      deleteExtension(input: { extensionId: "${escapeGql(extensionId)}" }) {
        status
        message
      }
    }`;

    const data = await this.gqlRequest(settings, mutation);
    const result = data?.deleteExtension;

    if (!result?.status) {
      throw new Error(result?.message || 'Failed to delete extension');
    }

    logger.info({ extensionId }, 'Deleted FreePBX extension via GraphQL');
    return result;
  }

  static async applyConfig(settings) {
    const mutation = `mutation {
      doreload(input: {}) {
        message
        status
        transaction_id
      }
    }`;

    const data = await this.gqlRequest(settings, mutation);
    const result = data?.doreload;

    if (!result?.status) {
      throw new Error(result?.message || 'Failed to apply configuration');
    }

    logger.info({ transactionId: result.transaction_id }, 'Applied FreePBX config via GraphQL');
    return result;
  }

  static clearTokenCache(settings) {
    if (settings) {
      TOKEN_CACHE.delete(cacheKey(settings));
    } else {
      TOKEN_CACHE.clear();
    }
  }
}

function escapeGql(str) {
  if (!str) return '';
  return String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}
