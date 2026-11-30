import { Client as SshClient } from 'ssh2';
import { buildSshConfig } from './ssh.client.js';

/**
 * Asterisk Manager Interface (AMI) client.
 *
 * AMI itself is a plaintext protocol, so we NEVER talk to it over the public network.
 * Instead AMI binds to 127.0.0.1 on the box (see provisioning/scripts/security.sh) and
 * we reach it through an SSH-forwarded channel: the login secret and all traffic are
 * encrypted by SSH end-to-end. The server record must have its secrets DECRYPTED
 * (see AsteriskServer.getByIdWithSecrets).
 */

const LOCAL_AMI_HOST = '127.0.0.1';

/**
 * Open an AMI stream tunneled through SSH to the box's loopback AMI port.
 * Resolves { conn, stream }; the caller MUST call conn.end() when done.
 */
function amiOpenTunnel(server, timeoutMs) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    const port = Number(server.ami_port) || 5038;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { conn.end(); } catch { /* noop */ }
      reject(err);
    };

    const timer = setTimeout(() => fail(new Error('AMI SSH tunnel timed out')), timeoutMs);

    conn.on('ready', () => {
      conn.forwardOut('127.0.0.1', 0, LOCAL_AMI_HOST, port, (err, stream) => {
        if (settled) return;
        clearTimeout(timer);
        if (err) return fail(err);
        settled = true;
        resolve({ conn, stream });
      });
    });
    conn.on('error', (err) => { clearTimeout(timer); fail(err); });

    try {
      conn.connect(buildSshConfig(server));
    } catch (err) {
      clearTimeout(timer);
      fail(err);
    }
  });
}

/** Parse a single AMI message block ("Key: Value" lines) into an object. */
function parseBlock(block) {
  const obj = {};
  for (const line of block.split('\r\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key) obj[key] = value;
  }
  return obj;
}

/**
 * Probe AMI auth over the SSH tunnel. Resolves { ok: true } on success or
 * { ok: false, error } otherwise. Never rejects — used by the health check.
 */
export function amiLogin(server, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const username = server.ami_username;
    const secret = server.ami_secret;
    if (!username || !secret) {
      return resolve({ ok: false, error: 'AMI credentials not configured' });
    }

    let conn;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { conn?.end(); } catch { /* noop */ }
      resolve(result);
    };

    const timer = setTimeout(() => finish({ ok: false, error: 'AMI login timed out' }), timeoutMs);

    amiOpenTunnel(server, timeoutMs).then(({ conn: c, stream }) => {
      conn = c;
      let buffer = '';
      stream.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        // First response block is terminated by a blank line.
        if (buffer.includes('\r\n\r\n')) {
          clearTimeout(timer);
          if (/Response:\s*Success/i.test(buffer)) {
            try { stream.write('Action: Logoff\r\n\r\n'); } catch { /* noop */ }
            finish({ ok: true });
          } else {
            const msg = (buffer.match(/Message:\s*(.*)/i) || [])[1] || 'AMI login rejected';
            finish({ ok: false, error: msg.trim() });
          }
        }
      });
      stream.on('error', (err) => { clearTimeout(timer); finish({ ok: false, error: err.message }); });
      stream.write(
        `Action: Login\r\nUsername: ${username}\r\nSecret: ${secret}\r\nEvents: off\r\n\r\n`
      );
    }).catch((err) => {
      clearTimeout(timer);
      finish({ ok: false, error: err.message });
    });
  });
}

/**
 * Run a "list"-style AMI action (e.g. PJSIPShowContacts) over the SSH tunnel and
 * collect the resulting event rows until the list completes. Resolves an array of
 * parsed event objects. Rejects on error.
 *
 * This is how FreePBX/VitalPBX read live endpoint/registration status.
 */
export function amiListAction(server, action, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const username = server.ami_username;
    const secret = server.ami_secret;
    if (!username || !secret) {
      return reject(new Error('AMI credentials not configured'));
    }

    let conn;
    let settled = false;
    const done = (fn, arg) => {
      if (settled) return;
      settled = true;
      try { conn?.end(); } catch { /* noop */ }
      fn(arg);
    };

    const timer = setTimeout(() => done(reject, new Error('AMI action timed out')), timeoutMs);

    amiOpenTunnel(server, timeoutMs).then(({ conn: c, stream }) => {
      conn = c;
      let buffer = '';
      let loggedIn = false;
      const events = [];

      stream.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let idx;
        while ((idx = buffer.indexOf('\r\n\r\n')) !== -1) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 4);
          const obj = parseBlock(block);

          if (!loggedIn) {
            if (/Response:\s*Success/i.test(block)) {
              loggedIn = true;
              stream.write(`Action: ${action}\r\nActionID: wisecall\r\n\r\n`);
            } else if (/Response:\s*Error/i.test(block)) {
              clearTimeout(timer);
              return done(reject, new Error(obj.Message || 'AMI login rejected'));
            }
            continue;
          }

          // After login: the list action streams Event rows then a "*Complete" event.
          if (obj.Event && /Complete$/i.test(obj.Event)) {
            clearTimeout(timer);
            try { stream.write('Action: Logoff\r\n\r\n'); } catch { /* noop */ }
            return done(resolve, events);
          }
          // Data rows carry an Event name (e.g. ContactList); skip the action's
          // own "Response: Success / EventList: start" acknowledgement.
          if (obj.Event) events.push(obj);
        }
      });
      stream.on('error', (err) => { clearTimeout(timer); done(reject, err); });

      stream.write(
        `Action: Login\r\nUsername: ${username}\r\nSecret: ${secret}\r\n\r\n`
      );
    }).catch((err) => {
      clearTimeout(timer);
      done(reject, err);
    });
  });
}
