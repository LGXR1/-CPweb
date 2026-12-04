'use strict';

const { DatabaseSync } = require('node:sqlite');
const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');

const deriveKey = promisify(scrypt);
const sessionAge = 30 * 24 * 60 * 60;
const loginWindow = 15 * 60 * 1000;
const maxSpaceBytes = 24 * 1024 * 1024;
const collections = ['memories', 'wishes', 'dates'];

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function respond(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers
  });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

async function readJson(req, limit) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw problem(415, '请使用网站提交数据');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw problem(413, '记录总量超过当前空间容量，请导出备份并减少照片后重试');
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  throw problem(400, '提交的数据格式不正确');
}

function validText(value, limit) {
  return typeof value === 'string' && value.length <= limit;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

function cleanSpace(value) {
  if (!value || (!validDate(value.start) && value.start !== '') || !validText(value.note, 160)) {
    throw problem(400, '日期或便签格式不正确');
  }
  const result = { start: value.start, note: value.note };
  for (const field of collections) {
    const items = value[field];
    if (!Array.isArray(items) || items.length > 1000) throw problem(400, '记录格式不正确或数量过多');
    const ids = new Set();
    result[field] = items.map(item => {
      if (!item || !validText(item.id, 100) || !item.id || ids.has(item.id) || !validText(item.title, field === 'wishes' ? 80 : 60)) {
        throw problem(400, '记录的名称或编号格式不正确');
      }
      ids.add(item.id);
      const { id, title, date, text, image, done } = item;
      if (field === 'wishes' && typeof done === 'boolean') return { id, title, done };
      if (field === 'dates' && validDate(date)) return { id, title, date };
      if (field === 'memories' && validDate(date) && validText(text, 2000) && validText(image, 4000000) &&
          (!image || /^data:image\/(jpeg|png|webp|gif);base64,[a-z0-9+/=]+$/i.test(image))) {
        return { id, title, date, text, image };
      }
      throw problem(400, '记录的日期、内容或照片格式不正确');
    });
  }
  return result;
}

function createSharedSpace({ directory, publicOrigin }) {
  const publicUrl = publicOrigin ? new URL(publicOrigin) : null;
  if (publicUrl && (publicUrl.origin !== publicOrigin || publicUrl.protocol !== 'https:')) {
    throw new Error('CPWEB_ORIGIN 必须是 HTTPS 网站地址，不含末尾斜杠或路径。');
  }

  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(directory, '小家.sqlite'));
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS account (
      id INTEGER PRIMARY KEY CHECK (id = 1), username TEXT NOT NULL, salt TEXT NOT NULL, password_key TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS space (
      id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, body TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS access_pin (
      id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL, password_key TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pin_attempts (
      id INTEGER PRIMARY KEY CHECK (id = 1), attempts INTEGER NOT NULL, until INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO pin_attempts VALUES (1, 0, 0);
  `);
  const accountRow = db.prepare('SELECT username, salt, password_key FROM account WHERE id = 1');
  const pinRow = db.prepare('SELECT salt, password_key FROM access_pin WHERE id = 1');
  const spaceRow = db.prepare('SELECT revision, body FROM space WHERE id = 1');
  const loginAttempts = new Map();
  const cookieName = publicUrl ? '__Host-cpweb_session' : 'cpweb_session';

  function cookie(token, age) {
    return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict${age === 0 ? '; Max-Age=0' : ''}${publicUrl ? '; Secure' : ''}`;
  }

  function newSession(res, username) {
    const token = randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?)').run(hash(token), Date.now() + sessionAge * 1000);
    return respond(res, 200, { authenticated: true, username }, { 'Set-Cookie': cookie(token, sessionAge) });
  }

  function session(req) {
    const cookieLine = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
    const token = cookieLine?.slice(cookieName.length + 1);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const tokenHash = hash(token);
    return db.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND expires > ?').get(tokenHash, Date.now()) ? tokenHash : null;
  }

  function rateLimitLogin(req) {
    const now = Date.now();
    for (const [client, entry] of loginAttempts) {
      if (entry.until <= now) loginAttempts.delete(client);
    }
    // The local reverse proxy is always the client in hosted mode. Ignore spoofable forwarding headers.
    const client = req.socket.remoteAddress;
    const entry = loginAttempts.get(client) || { count: 0, until: now + loginWindow };
    if (entry.count >= 10) throw problem(429, '尝试次数过多，请稍后再试');
    entry.count++;
    loginAttempts.set(client, entry);
    return client;
  }

  function expectedOrigin(req) {
    if (publicUrl) return req.headers.host === publicUrl.host ? publicOrigin : null;
    const host = req.headers.host;
    const port = req.socket.localPort;
    if (host === `127.0.0.1:${port}` || host === `localhost:${port}`) return `http://${host}`;
    if (port === 80 && (host === '127.0.0.1' || host === 'localhost')) return `http://${host}`;
    return null;
  }

  function isLocalSetup(req, origin) {
    return !publicUrl && req.socket.remoteAddress === '127.0.0.1' &&
      (origin === `http://127.0.0.1:${req.socket.localPort}` || origin === `http://localhost:${req.socket.localPort}`);
  }

  function reservePinAttempt() {
    const now = Date.now();
    const result = db.prepare(`
      UPDATE pin_attempts
      SET attempts = CASE WHEN until <= ? THEN 1 ELSE attempts + 1 END,
          until = CASE WHEN until <= ? THEN ? ELSE until END
      WHERE id = 1 AND (until <= ? OR attempts < 5)
    `).run(now, now, now + loginWindow, now);
    if (!result.changes) throw problem(429, '尝试次数过多，请 15 分钟后再试');
  }

  async function route(req, res, pathname, origin) {
    const { method } = req;
    if (method !== 'GET' && req.headers.origin !== origin) throw problem(403, '请从小家页面提交');

    const account = accountRow.get();
    const pin = pinRow.get();
    const tokenHash = session(req);
    if (method === 'GET' && pathname === '/api/session') {
      return respond(res, 200, {
        configured: !!pin,
        legacyAccount: !!account && !pin,
        canSetup: !pin && isLocalSetup(req, origin),
        authenticated: !!(pin && tokenHash),
        legacyAuthenticated: !!(account && !pin && tokenHash)
      });
    }

    if (method === 'POST' && pathname === '/api/login') {
      if (pin) throw problem(403, '请使用 6 位数字密码');
      if (!isLocalSetup(req, origin)) throw problem(403, '请在服务器本机验证原账号并设置密码');
      if (!account) throw problem(400, '共享账号尚未设置');
      const client = rateLimitLogin(req);
      const { username, password } = await readJson(req, 2048);
      if (!validText(username, 80) || !validText(password, 128)) throw problem(401, '账号名或密码不正确');
      const actualKey = await deriveKey(password, account.salt, 64);
      if (!timingSafeEqual(actualKey, Buffer.from(account.password_key, 'hex')) || username.trim() !== account.username) {
        throw problem(401, '账号名或密码不正确');
      }
      if (pinRow.get()) throw problem(403, '请使用 6 位数字密码');
      loginAttempts.delete(client);
      return newSession(res, account.username);
    }

    if (method === 'POST' && pathname === '/api/pin/setup') {
      if (!isLocalSetup(req, origin)) throw problem(403, '请在服务器本机设置密码');
      if (pin) throw problem(409, '密码已设置，请直接登录');
      if (account && !tokenHash) throw problem(401, '请先登录原来的账号');
      const { password } = await readJson(req, 2048);
      if (typeof password !== 'string' || !/^\d{6}$/.test(password)) throw problem(400, '请输入 6 位数字密码');
      const salt = randomBytes(16).toString('hex');
      const passwordKey = (await deriveKey(password, salt, 64)).toString('hex');
      if (account && !session(req)) throw problem(401, '请先登录原来的账号');
      const result = db.prepare('INSERT OR IGNORE INTO access_pin VALUES (1, ?, ?)').run(salt, passwordKey);
      if (!result.changes) throw problem(409, '密码已设置，请直接登录');
      db.prepare('DELETE FROM sessions').run();
      return newSession(res);
    }

    if (method === 'POST' && pathname === '/api/pin/login') {
      if (!pin) throw problem(400, '密码尚未设置');
      const { password } = await readJson(req, 2048);
      if (typeof password !== 'string' || !/^\d{6}$/.test(password)) throw problem(400, '请输入 6 位数字密码');
      reservePinAttempt();
      const actualKey = await deriveKey(password, pin.salt, 64);
      if (!timingSafeEqual(actualKey, Buffer.from(pin.password_key, 'hex'))) {
        throw problem(401, '数字密码不正确');
      }
      db.prepare('UPDATE pin_attempts SET attempts = 0, until = 0 WHERE id = 1').run();
      return newSession(res);
    }

    if (!pin || !tokenHash) throw problem(401, '请输入密码');

    if (method === 'POST' && pathname === '/api/logout') {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return respond(res, 200, {}, { 'Set-Cookie': cookie('', 0) });
    }

    if (pathname !== '/api/space') throw problem(404, '找不到此功能');
    if (method === 'GET') {
      const current = spaceRow.get();
      const revision = current?.revision || 0;
      if (req.headers['if-none-match'] === `"${revision}"`) return respond(res, 304);
      return respond(res, 200, {
        revision,
        data: current ? JSON.parse(current.body) : null
      }, { ETag: `"${revision}"` });
    }
    if (method !== 'PUT') throw problem(405, '不支持这个操作');

    const { revision, data } = await readJson(req, maxSpaceBytes);
    if (!Number.isSafeInteger(revision) || revision < 0) throw problem(400, '共享记录版本无效');
    const updated = cleanSpace(data);
    if (!session(req)) throw problem(401, '请登录共享账号');
    const body = JSON.stringify(updated);
    const result = revision === 0
      ? db.prepare('INSERT OR IGNORE INTO space VALUES (1, 1, ?)').run(body)
      : db.prepare('UPDATE space SET revision = revision + 1, body = ? WHERE id = 1 AND revision = ?').run(body, revision);
    if (!result.changes) throw problem(409, '另一台设备刚更新了小家');
    return respond(res, 200, { revision: revision + 1, data: updated });
  }

  async function handle(req, res, pathname, origin) {
    try {
      await route(req, res, pathname, origin);
    } catch (error) {
      if (!error.status) console.error('共享请求失败', error.code || error.name);
      if (!res.destroyed && !res.headersSent) respond(res, error.status || 500, { error: error.status ? error.message : '暂时无法访问小家，请稍后再试' });
    }
  }

  return { expectedOrigin, handle };
}

module.exports = { createSharedSpace };
