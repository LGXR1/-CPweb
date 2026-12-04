'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, scryptSync } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const http = require('node:http');

async function main() {
  const tempRoot = await fs.realpath(os.tmpdir());
  const temp = await fs.mkdtemp(path.join(tempRoot, 'cpweb-pin-'));
  const database = new DatabaseSync(path.join(temp, '小家.sqlite'));
  const salt = randomBytes(16).toString('hex');
  const legacyPassword = 'old-account-password-123';
  database.exec(`
    CREATE TABLE account (id INTEGER PRIMARY KEY, username TEXT NOT NULL, salt TEXT NOT NULL, password_key TEXT NOT NULL);
    CREATE TABLE space (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL);
  `);
  database.prepare('INSERT INTO account VALUES (1, ?, ?, ?)').run(
    'old-user', salt, scryptSync(legacyPassword, salt, 64).toString('hex')
  );
  database.prepare('INSERT INTO space VALUES (1, 1, ?)').run(JSON.stringify({
    start: '', note: '旧便签', memories: [{ id: 'old', title: '旧照片', date: '2026-01-01', text: '回忆', image: '' }],
    wishes: [], dates: []
  }));
  database.close();

  let server, origin;
  async function start(publicOrigin = '') {
    server = spawn(process.execPath, ['server.js'], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, PORT: '0', CPWEB_ORIGIN: publicOrigin, CPWEB_DATA_DIR: temp },
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
    origin = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Server startup timed out')), 8000);
      server.once('error', reject);
      server.once('exit', code => reject(Error('Server exited ' + code)));
      server.stdout.on('data', chunk => {
        const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(timer); resolve(match[0]); }
      });
    });
  }
  async function request(route, { method = 'GET', body, cookie, source = origin } = {}) {
    const response = await fetch(origin + route, {
      method,
      headers: { Connection: 'close', Origin: source, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000)
    });
    const text = await response.text();
    const json = response.headers.get('content-type')?.startsWith('application/json');
    return { status: response.status, body: text && json ? JSON.parse(text) : null, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  async function stop() {
    if (!server || server.exitCode !== null) return;
    const exited = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await exited;
  }
  function proxyRequest(route, { method = 'GET', body, cookie } = {}) {
    return new Promise((resolve, reject) => {
      const request = http.request(origin + route, {
        method,
        headers: { Host: 'home.example.invalid', Origin: 'https://home.example.invalid',
          ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }
      }, response => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
      });
      request.on('error', reject);
      request.setTimeout(8000, () => request.destroy(Error('Request timed out')));
      request.end(body ? JSON.stringify(body) : undefined);
    });
  }

  try {
    await start();
    const status = await request('/api/session');
    assert.equal(status.body.legacyAccount, true);
    assert.equal((await request('/api/pin/setup', { method: 'POST', body: { password: '012345' } })).status, 401);
    const legacy = await request('/api/login', { method: 'POST', body: { username: 'old-user', password: legacyPassword } });
    assert.equal(legacy.status, 200);
    assert.equal((await request('/api/space', { cookie: legacy.cookie })).status, 401);
    assert.equal((await request('/api/pin/setup', { method: 'POST', cookie: legacy.cookie, body: { password: '12345' } })).status, 400);
    const setup = await request('/api/pin/setup', { method: 'POST', cookie: legacy.cookie, body: { password: '012345' } });
    assert.equal(setup.status, 200);
    assert.equal((await request('/api/space', { cookie: legacy.cookie })).status, 401);
    assert.equal((await request('/api/login', { method: 'POST', body: { username: 'old-user', password: legacyPassword } })).status, 403);
    const shared = await request('/api/space', { cookie: setup.cookie });
    assert.equal(shared.body.data.memories[0].title, '旧照片');
    assert.equal((await request('/api/pin/login', { method: 'POST', body: { password: '012345' }, source: 'https://bad.invalid' })).status, 403);
    const partner = await request('/api/pin/login', { method: 'POST', body: { password: '012345' } });
    assert.equal(partner.status, 200);
    assert.equal((await request('/api/space', { cookie: partner.cookie })).body.data.note, '旧便签');
    for (let i = 0; i < 5; i++) {
      assert.equal((await request('/api/pin/login', { method: 'POST', body: { password: '999999' } })).status, 401);
    }
    assert.equal((await request('/api/pin/login', { method: 'POST', body: { password: '012345' } })).status, 429);
    await stop();
    await start();
    assert.equal((await request('/api/pin/login', { method: 'POST', body: { password: '012345' } })).status, 429);
    await stop();
    const resetDb = new DatabaseSync(path.join(temp, '小家.sqlite'));
    resetDb.exec('UPDATE pin_attempts SET attempts = 0, until = 0 WHERE id = 1');
    resetDb.close();
    await start('https://home.example.invalid');
    assert.equal((await request('/api/session')).status, 421);
    const proxyLogin = await proxyRequest('/api/pin/login', { method: 'POST', body: { password: '012345' } });
    assert.equal(proxyLogin.status, 200);
    const secureCookie = proxyLogin.headers['set-cookie'][0];
    assert.match(secureCookie, /^__Host-cpweb_session=/);
    assert.match(secureCookie, /; Secure/);
    const proxySpace = await proxyRequest('/api/space', { cookie: secureCookie.split(';')[0] });
    assert.equal(JSON.parse(proxySpace.body).data.memories[0].title, '旧照片');
    console.log('通过：旧账号迁移、记录保留、前导零密码、独立会话、跨站保护、重启后限速及 HTTPS 代理');
  } finally {
    await stop();
    const resolved = await fs.realpath(temp).catch(() => null);
    if (resolved && path.dirname(resolved) === tempRoot && path.basename(resolved).startsWith('cpweb-pin-')) {
      await fs.rm(resolved, { recursive: true, force: true });
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
