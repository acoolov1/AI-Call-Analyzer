import { Client as SshClient } from 'ssh2';
import { FreePbxSshService } from './freepbx-ssh.service.js';

function shellEscape(value) {
  return `'${String(value ?? '').replace(/'/g, `'\"'\"'`)}'`;
}

function normalizeMysqlValue(value) {
  const text = String(value ?? '').trim();
  if (!text || text === '\\N' || text.toUpperCase() === 'NULL') {
    return '';
  }
  return text;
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

function sshExec(conn, command, timeoutMs = 30000) {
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

async function mysqlQuery(settings, sql, timeoutMs = 30000) {
  const conn = await sshConnect(settings);
  try {
    const cmd = `mysql -u root asterisk -B -N -e ${shellEscape(sql)}`;
    const result = await sshExec(conn, cmd, timeoutMs);
    if (result.code !== 0) {
      throw new Error(result.stderr || result.stdout || 'MySQL command failed');
    }
    return result.stdout;
  } finally {
    conn.end();
  }
}

export class FreepbxInboundRoutesService {
  static async loadAllRoutesForMutation(settings) {
    const sql = `
      SELECT extension, cidnum, description, destination
      FROM incoming
    `;
    const stdout = await mysqlQuery(settings, sql, 15000);
    if (!stdout) return [];

    return stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [rawExtension = '', rawCidnum = '', rawDescription = '', rawDestination = ''] = line.split('\t');
        const extension = normalizeMysqlValue(rawExtension);
        const cidnum = normalizeMysqlValue(rawCidnum);
        const description = normalizeMysqlValue(rawDescription);
        const destination = normalizeMysqlValue(rawDestination);
        return {
          id: `${extension}/${cidnum}`,
          extension,
          cidnum,
          description,
          destination,
        };
      });
  }
}
