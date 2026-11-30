import https from 'node:https';
import http from 'node:http';
import { logger } from '../../../utils/logger.js';

const TOKEN_CACHE = new Map();
const TOKEN_MARGIN_MS = 120_000;

function flexFetch(url, options = {}, { allowSelfSigned = false } = {}) {
  if (!allowSelfSigned) return fetch(url, options);

  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const isHttps = parsed.protocol === 'https:';
    const mod = isHttps ? https : http;

    const reqOpts = {
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: options.method || 'GET',
      headers: options.headers || {},
      rejectUnauthorized: false,
      timeout: 15000,
    };

    const req = mod.request(reqOpts, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          text: async () => body,
          json: async () => JSON.parse(body),
        });
      });
    });

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timed out')); });

    if (options.body) req.write(options.body);
    req.end();
  });
}

function buildBaseUrl(settings) {
  const protocol = settings.graphql_tls === true ? 'https' : 'http';
  const host = settings.graphql_host || settings.ssh_host || settings.host || '';
  if (!host) throw new Error('No FreePBX host configured for GraphQL API');
  const port = settings.graphql_port ? `:${settings.graphql_port}` : '';
  return `${protocol}://${host}${port}`;
}

const DEFAULT_SCOPE = 'gql:core+gql:framework';

function cacheKey(settings, scope) {
  const host = settings.graphql_host || settings.ssh_host || settings.host || '';
  return `${host}:${settings.graphql_client_id || ''}:${scope || DEFAULT_SCOPE}`;
}

export class FreepbxGraphqlService {
  static async getToken(settings, { scope } = {}) {
    const requestedScope = scope || DEFAULT_SCOPE;
    const key = cacheKey(settings, requestedScope);
    const cached = TOKEN_CACHE.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.accessToken;
    }

    const clientId = settings.graphql_client_id;
    const clientSecret = settings.graphql_client_secret;
    if (!clientId || !clientSecret) {
      throw new Error('API credentials (Client ID and Secret) are not configured');
    }

    const base = buildBaseUrl(settings);
    const tokenUrl = `${base}/admin/api/api/token`;

    const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

    const useSelfSigned = settings.graphql_tls === true;
    const res = await flexFetch(tokenUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `grant_type=client_credentials&scope=${requestedScope}`,
    }, { allowSelfSigned: useSelfSigned });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`API token request failed (${res.status}): ${text}`);
    }

    const data = await res.json();
    if (!data.access_token) {
      throw new Error('API token response missing access_token');
    }

    const expiresIn = (data.expires_in || 3600) * 1000;
    TOKEN_CACHE.set(key, {
      accessToken: data.access_token,
      expiresAt: Date.now() + expiresIn - TOKEN_MARGIN_MS,
    });

    return data.access_token;
  }

  static async gqlRequest(settings, query, variables, { scope } = {}) {
    const token = await this.getToken(settings, { scope });
    const base = buildBaseUrl(settings);
    const gqlUrl = `${base}/admin/api/api/gql`;

    const body = { query };
    if (variables) body.variables = variables;

    const useSelfSigned = settings.graphql_tls === true;
    const res = await flexFetch(gqlUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    }, { allowSelfSigned: useSelfSigned });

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

  /**
   * Make an authenticated REST API request to FreePBX.
   * @param {object} settings - FreePBX connection settings
   * @param {string} path - REST path after /admin/api/api/rest/ (e.g. 'hotelwakeup/wakeup')
   * @param {object} options - { method, body, scope }
   */
  static async restRequest(settings, path, { method = 'GET', body, scope } = {}) {
    const restScope = scope || 'rest';
    const token = await this.getToken(settings, { scope: restScope });
    const base = buildBaseUrl(settings);
    const url = `${base}/admin/api/api/rest/${path.replace(/^\//, '')}`;

    const useSelfSigned = settings.graphql_tls === true;
    const fetchOpts = {
      method,
      headers: {
        'Authorization': `Bearer ${token}`,
      },
    };
    if (body !== undefined && method !== 'GET') {
      fetchOpts.headers['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify(body);
    }

    const res = await flexFetch(url, fetchOpts, { allowSelfSigned: useSelfSigned });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`REST API request failed (${res.status}): ${text}`);
    }

    return res.json();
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
      if (result?.status === null && result?.message === null) {
        throw new Error('Extension update rejected by PBX – this usually means the extension has no linked User Manager account (e.g. it was created via SSH). Delete and re-add it through the Extensions page to fix.');
      }
      throw new Error(`Failed to update extension: ${result?.message || 'Unknown error'}`);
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

  static async fetchAllInboundRoutes(settings, options = {}) {
    const includeDestinationConnection = options.includeDestinationConnection !== false;
    const query = `query {
      allInboundRoutes {
        totalCount
        inboundRoutes {
          id
          extension
          cidnum
          description
          ${includeDestinationConnection ? 'destinationConnection' : ''}
        }
      }
    }`;

    const data = await this.gqlRequest(settings, query);
    const result = data?.allInboundRoutes;
    return {
      totalCount: result?.totalCount || 0,
      routes: (result?.inboundRoutes || []).map(r => ({
        id: r.id,
        extension: r.extension || '',
        cidnum: r.cidnum || '',
        description: r.description || '',
        destination: includeDestinationConnection ? (r.destinationConnection || '') : '',
      })),
    };
  }

  static async addInboundRoute(settings, params) {
    const { extension, cidnum, description, destination } = params;
    const inputParts = [`destination: "${escapeGql(destination)}"`];
    if (extension) inputParts.push(`extension: "${escapeGql(extension)}"`);
    if (cidnum) inputParts.push(`cidnum: "${escapeGql(cidnum)}"`);
    if (description) inputParts.push(`description: "${escapeGql(description)}"`);

    const mutation = `mutation {
      addInboundRoute(input: { ${inputParts.join(', ')} }) {
        status
        message
        inboundRoute { id extension cidnum description destinationConnection }
      }
    }`;

    const data = await this.gqlRequest(settings, mutation);
    const result = data?.addInboundRoute;
    if (!result?.status) {
      throw new Error(result?.message || 'Failed to add inbound route');
    }
    logger.info({ extension, description }, 'Created inbound route via GraphQL');
    return result;
  }

  static async updateInboundRoute(settings, params) {
    const { extension, cidnum, oldExtension, oldCidnum, description, destination } = params;
    const inputParts = [
      `extension: "${escapeGql(extension)}"`,
      `destination: "${escapeGql(destination)}"`,
    ];
    if (cidnum !== undefined) inputParts.push(`cidnum: "${escapeGql(cidnum || '')}"`);
    if (oldExtension) inputParts.push(`oldExtension: "${escapeGql(oldExtension)}"`);
    if (oldCidnum !== undefined) inputParts.push(`oldCidnum: "${escapeGql(oldCidnum || '')}"`);
    if (description !== undefined) inputParts.push(`description: "${escapeGql(description || '')}"`);

    const mutation = `mutation {
      updateInboundRoute(input: { ${inputParts.join(', ')} }) {
        status
        message
        inboundRoute { id extension cidnum description destinationConnection }
      }
    }`;

    const data = await this.gqlRequest(settings, mutation);
    const result = data?.updateInboundRoute;
    if (!result?.status) {
      throw new Error(result?.message || 'Failed to update inbound route');
    }
    logger.info({ extension, description }, 'Updated inbound route via GraphQL');
    return result;
  }

  static async removeInboundRoute(settings, id) {
    const mutation = `mutation {
      removeInboundRoute(input: { id: "${escapeGql(id)}" }) {
        status
        message
        deletedId
      }
    }`;

    const data = await this.gqlRequest(settings, mutation);
    const result = data?.removeInboundRoute;
    if (!result?.status) {
      throw new Error(result?.message || 'Failed to remove inbound route');
    }
    logger.info({ id }, 'Removed inbound route via GraphQL');
    return result;
  }

  static async fetchVoiceMail(settings, extensionId) {
    const query = `query {
      fetchVoiceMail(extensionId: "${escapeGql(String(extensionId))}") {
        status
        message
        password
        name
        context
      }
    }`;

    const vmScope = `${DEFAULT_SCOPE}+gql:voicemail`;
    const data = await this.gqlRequest(settings, query, undefined, { scope: vmScope });
    const result = data?.fetchVoiceMail;

    if (!result?.status) {
      throw new Error(result?.message || 'Failed to fetch voicemail');
    }

    return {
      password: result.password || '',
      name: result.name || '',
      vmcontext: result.context || '',
    };
  }

  // ── Ring Groups (gql:ringgroups) ──

  static async fetchAllRingGroups(settings) {
    // FreePBX 15 ringgroup GraphQL does not expose changecid/fixedcid.
    // Keep the list query to fields that exist on both v15 and v16.
    const query = `query {
      fetchAllRingGroups {
        totalCount
        ringgroups {
          id groupNumber description strategy groupList groupTime groupPrefix
          ringingMusic callRecording postAnswer callerMessage alertInfo
          needConf ignoreCallForward ignoreCallWait pickupCall callProgress
          answeredElseWhere
        }
      }
    }`;
    const scope = `${DEFAULT_SCOPE}+gql:ringgroups`;
    const data = await this.gqlRequest(settings, query, undefined, { scope });
    const result = data?.fetchAllRingGroups;
    return {
      totalCount: result?.totalCount || 0,
      ringGroups: (result?.ringgroups || []).map(rg => ({
        id: rg.id,
        groupNumber: rg.groupNumber,
        description: rg.description || '',
        strategy: rg.strategy || 'ringall',
        extensionList: rg.groupList || '',
        ringTime: rg.groupTime || 20,
        groupPrefix: rg.groupPrefix || '',
        ringingMusic: rg.ringingMusic || '',
        callRecording: rg.callRecording || 'dontcare',
        postAnswer: rg.postAnswer || '',
        callerMessage: rg.callerMessage || '',
        alertInfo: rg.alertInfo || '',
        needConf: rg.needConf || false,
        ignoreCallForward: rg.ignoreCallForward || false,
        ignoreCallWait: rg.ignoreCallWait || false,
        pickupCall: rg.pickupCall || false,
        callProgress: rg.callProgress || false,
        answeredElseWhere: rg.answeredElseWhere || false,
        changecid: rg.changecid || '',
        fixedcid: rg.fixedcid || '',
      })),
    };
  }

  static async addRingGroup(settings, params) {
    const { groupNumber, description, strategy, extensionList, ringTime, groupPrefix, postAnswer, ringingMusic, callRecording } = params;
    const inputParts = [
      `groupNumber: ${Number(groupNumber)}`,
      `strategy: "${escapeGql(strategy || 'ringall')}"`,
      `extensionList: "${escapeGql(extensionList)}"`,
    ];
    if (description) inputParts.push(`description: "${escapeGql(description)}"`);
    if (ringTime !== undefined) inputParts.push(`ringTime: "${escapeGql(String(ringTime))}"`);
    if (groupPrefix) inputParts.push(`groupPrefix: "${escapeGql(groupPrefix)}"`);
    if (postAnswer) inputParts.push(`postAnswer: "${escapeGql(postAnswer)}"`);
    if (ringingMusic) inputParts.push(`ringingMusic: "${escapeGql(ringingMusic)}"`);
    if (callRecording) inputParts.push(`callRecording: "${escapeGql(callRecording)}"`);

    const mutation = `mutation {
      addRingGroup(input: { ${inputParts.join(', ')} }) {
        status message response { id groupNumber description }
      }
    }`;
    const scope = `${DEFAULT_SCOPE}+gql:ringgroups`;
    const data = await this.gqlRequest(settings, mutation, undefined, { scope });
    const result = data?.addRingGroup;
    if (!result?.status) throw new Error(result?.message || 'Failed to add ring group');
    logger.info({ groupNumber, description }, 'Created ring group via GraphQL');
    return result;
  }

  static async updateRingGroup(settings, params) {
    const { groupNumber, description, strategy, extensionList, ringTime, groupPrefix, postAnswer, ringingMusic, callRecording } = params;
    const inputParts = [`groupNumber: ${Number(groupNumber)}`];
    if (description !== undefined) inputParts.push(`description: "${escapeGql(description)}"`);
    if (strategy) inputParts.push(`strategy: "${escapeGql(strategy)}"`);
    if (extensionList !== undefined) inputParts.push(`extensionList: "${escapeGql(extensionList)}"`);
    if (ringTime !== undefined) inputParts.push(`ringTime: "${escapeGql(String(ringTime))}"`);
    if (groupPrefix !== undefined) inputParts.push(`groupPrefix: "${escapeGql(groupPrefix)}"`);
    if (postAnswer !== undefined) inputParts.push(`postAnswer: "${escapeGql(postAnswer)}"`);
    if (ringingMusic !== undefined) inputParts.push(`ringingMusic: "${escapeGql(ringingMusic)}"`);
    if (callRecording !== undefined) inputParts.push(`callRecording: "${escapeGql(callRecording)}"`);

    const mutation = `mutation {
      updateRingGroup(input: { ${inputParts.join(', ')} }) {
        status message response { id groupNumber description }
      }
    }`;
    const scope = `${DEFAULT_SCOPE}+gql:ringgroups`;
    const data = await this.gqlRequest(settings, mutation, undefined, { scope });
    const result = data?.updateRingGroup;
    if (!result?.status) throw new Error(result?.message || 'Failed to update ring group');
    logger.info({ groupNumber }, 'Updated ring group via GraphQL');
    return result;
  }

  static async deleteRingGroup(settings, groupNumber) {
    const mutation = `mutation {
      deleteRingGroup(input: { groupNumber: ${Number(groupNumber)} }) {
        status message
      }
    }`;
    const scope = `${DEFAULT_SCOPE}+gql:ringgroups`;
    const data = await this.gqlRequest(settings, mutation, undefined, { scope });
    const result = data?.deleteRingGroup;
    if (!result?.status) throw new Error(result?.message || 'Failed to delete ring group');
    logger.info({ groupNumber }, 'Deleted ring group via GraphQL');
    return result;
  }

  static clearTokenCache(settings) {
    if (settings) {
      for (const key of [...TOKEN_CACHE.keys()]) {
        const host = settings.graphql_host || settings.ssh_host || settings.host || '';
        const prefix = `${host}:${settings.graphql_client_id || ''}:`;
        if (key.startsWith(prefix)) TOKEN_CACHE.delete(key);
      }
    } else {
      TOKEN_CACHE.clear();
    }
  }
}

function escapeGql(str) {
  if (!str) return '';
  return String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}
