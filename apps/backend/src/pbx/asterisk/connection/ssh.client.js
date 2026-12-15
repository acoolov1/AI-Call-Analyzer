import { Client as SshClient } from 'ssh2';
import SftpClient from 'ssh2-sftp-client';
import { logger } from '../../../utils/logger.ts';

/**
 * Build an ssh2 connection config from a server record that already has its secrets
 * DECRYPTED (see AsteriskServer.getByIdWithSecrets). Supports private-key auth
 * (with optional passphrase) or password auth.
 */
export function buildSshConfig(server) {
  const cfg = {
    host: server.ssh_host,
    port: Number(server.ssh_port) || 22,
    username: server.ssh_username || 'root',
    readyTimeout: 20000,
  };
  if (server.ssh_private_key) {
    cfg.privateKey = server.ssh_private_key;
    if (server.ssh_passphrase) cfg.passphrase = server.ssh_passphrase;
  } else if (server.ssh_password) {
    cfg.password = server.ssh_password;
  }
  return cfg;
}

/** Open a ready ssh2 connection. Caller must conn.end(). */
export function connect(server) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    conn.on('ready', () => resolve(conn));
    conn.on('error', reject);
    try {
      conn.connect(buildSshConfig(server));
    } catch (err) {
      reject(err);
    }
  });
}

/** Run a single command over an existing connection. */
export function exec(conn, command, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SSH command timed out')), timeoutMs);
    conn.exec(command, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        return reject(err);
      }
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

/** Convenience: open, run one command, close. */
export async function execOnce(server, command, timeoutMs = 120000) {
  const conn = await connect(server);
  try {
    return await exec(conn, command, timeoutMs);
  } finally {
    conn.end();
  }
}

/**
 * Split the output of a command that prints `==NAME==` marker lines before each reading
 * into { NAME: text }, so one SSH call can return several readings.
 */
export function markedSections(output) {
  const sections = {};
  const parts = String(output || '').split(/^==(.+)==$/m);
  for (let i = 1; i < parts.length; i += 2) sections[parts[i]] = parts[i + 1].replace(/^\n/, '');
  return sections;
}

/**
 * Run a sequence of commands, invoking onProgress({ step, index, total, result })
 * after each. Stops and throws on the first non-zero exit code.
 */
export async function execSequence(server, steps, onProgress) {
  const conn = await connect(server);
  const results = [];
  try {
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const label = step.label || `step ${i + 1}`;
      const result = await exec(conn, step.command, step.timeoutMs || 120000);
      results.push({ label, ...result });
      if (typeof onProgress === 'function') {
        await onProgress({ step: label, index: i, total: steps.length, result });
      }
      if (result.code !== 0 && !step.allowFailure) {
        const err = new Error(`Provision step failed (${label}): ${result.stderr || result.stdout}`);
        err.step = label;
        err.results = results;
        throw err;
      }
    }
    return results;
  } finally {
    conn.end();
  }
}

/**
 * Run a batch of work over ONE SSH connection: `work` receives a session with
 *   exec(command, timeoutMs)            -> { stdout, stderr, code }
 *   writeFile(remotePath, content, mode) over the same connection's SFTP channel
 * The connection is closed when `work` settles.
 */
export async function withSession(server, work) {
  const conn = await connect(server);
  try {
    const sftp = await new Promise((resolve, reject) => {
      conn.sftp((err, channel) => (err ? reject(err) : resolve(channel)));
    });
    const session = {
      exec: (command, timeoutMs) => exec(conn, command, timeoutMs),
      writeFile: (remotePath, content, mode) => new Promise((resolve, reject) => {
        sftp.writeFile(remotePath, Buffer.from(content, 'utf8'), { mode }, (err) => (err ? reject(err) : resolve()));
      }),
    };
    return await work(session);
  } finally {
    conn.end();
  }
}

/** Upload a string to a remote path over SFTP (creates parent dirs). */
export async function putFile(server, remotePath, content) {
  const sftp = new SftpClient(`ast-${Date.now()}`);
  try {
    await sftp.connect(buildSshConfig(server));
    const dir = remotePath.slice(0, remotePath.lastIndexOf('/'));
    if (dir) {
      try { await sftp.mkdir(dir, true); } catch { /* exists */ }
    }
    await sftp.put(Buffer.from(content, 'utf8'), remotePath);
  } finally {
    await sftp.end().catch((e) => logger.debug({ e: e?.message }, 'sftp end error'));
  }
}
