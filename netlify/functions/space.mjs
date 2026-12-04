import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const cookieName = '__Host-cpweb_session';
const sessionSeconds = 12 * 60 * 60;
const photoPattern = /^photo:([a-f0-9]{64})$/;

function error(status, message) {
  return Object.assign(new Error(message), { status });
}

function reply(status, body, extra = {}) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra };
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
}

function settings(env) {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, CPWEB_PIN, CPWEB_SESSION_SECRET, CPWEB_SITE_ORIGIN } = env;
  let database, site;
  try { database = new URL(SUPABASE_URL); site = new URL(CPWEB_SITE_ORIGIN); } catch { throw error(503, '网站尚未完成云端配置'); }
  if (database.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/i.test(database.hostname) ||
      database.origin !== SUPABASE_URL || site.protocol !== 'https:' || site.origin !== CPWEB_SITE_ORIGIN ||
      !SUPABASE_SECRET_KEY?.startsWith('sb_secret_') || !/^\d{6}$/.test(CPWEB_PIN || '') ||
      (CPWEB_SESSION_SECRET && !/^[a-f0-9]{64}$/i.test(CPWEB_SESSION_SECRET))) {
    throw error(503, '网站尚未完成云端配置');
  }
  const signingSecret = CPWEB_SESSION_SECRET || createHmac('sha256', SUPABASE_SECRET_KEY).update('cpweb-session-key-v1').digest('hex');
  return { database: database.origin, site: site.origin, secret: SUPABASE_SECRET_KEY, pin: CPWEB_PIN, signingSecret };
}

function mac(config, value) {
  const key = createHmac('sha256', config.signingSecret).update('cpweb:' + config.pin).digest();
  return createHmac('sha256', key).update(value).digest('hex');
}

function createSession(config) {
  const payload = Math.floor(Date.now() / 1000) + sessionSeconds + '.' + randomBytes(24).toString('hex');
  return payload + '.' + mac(config, payload);
}

function authenticated(request, config) {
  const cookie = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  if (!cookie) return false;
  const match = /^(\d{10,12})\.([a-f0-9]{48})\.([a-f0-9]{64})$/.exec(cookie);
  if (!match || Number(match[1]) <= Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(mac(config, match[1] + '.' + match[2]), 'hex');
  return timingSafeEqual(expected, Buffer.from(match[3], 'hex'));
}

async function jsonBody(request, maxBytes) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw error(415, '请使用网站提交数据');
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw error(413, '内容过大，请减少照片后重试');
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maxBytes) throw error(413, '内容过大，请减少照片后重试');
  try {
    const value = JSON.parse(Buffer.from(bytes).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  throw error(400, '提交的数据格式不正确');
}

function cleanSpace(value) {
  const text = (x, n) => typeof x === 'string' && x.length <= n;
  const date = x => {
    if (!text(x, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
    const parsed = new Date(x + 'T00:00:00Z');
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === x;
  };
  if (!value || (value.start !== '' && !date(value.start)) || !text(value.note, 160)) throw error(400, '日期或便签格式不正确');
  const result = { start: value.start, note: value.note };
  for (const field of ['memories', 'wishes', 'dates']) {
    if (!Array.isArray(value[field]) || value[field].length > 1000) throw error(400, '记录格式不正确或数量过多');
    const ids = new Set();
    result[field] = value[field].map(item => {
      if (!item || !text(item.id, 100) || !item.id || ids.has(item.id) || !text(item.title, field === 'wishes' ? 80 : 60)) throw error(400, '记录名称或编号不正确');
      ids.add(item.id);
      const { id, title, done, date: created, image, text: content } = item;
      if (field === 'wishes' && typeof done === 'boolean') return { id, title, done };
      if (field === 'dates' && date(created)) return { id, title, date: created };
      if (field === 'memories' && date(created) && text(content, 2000) && text(image, 70) && (!image || photoPattern.test(image))) {
        return { id, title, date: created, text: content, image };
      }
      throw error(400, '记录日期、内容或照片不正确');
    });
  }
  return result;
}

export function createHandler(env = process.env, upstream = fetch) {
  return async request => {
    try {
      const config = settings(env);
      const url = new URL(request.url);
      if (url.origin !== config.site) throw error(403, '请从小家网址访问');
      if (request.method !== 'GET' && request.headers.get('origin') !== config.site) throw error(403, '请从小家页面提交');
      const path = url.pathname;
      const hasSession = authenticated(request, config);
      const headers = { apikey: config.secret, 'User-Agent': 'cpweb-server/1.0' };
      const call = async (endpoint, options = {}) => {
        let response;
        try {
          response = await upstream(config.database + endpoint, {
            ...options, headers: { ...headers, ...options.headers }, signal: AbortSignal.timeout(20000)
          });
        } catch { throw error(503, '云端服务暂时无法连接，请稍后重试'); }
        if (!response.ok) throw error(503, '云端服务暂时不可用，请检查数据库和照片空间配置');
        return response;
      };
      if (request.method === 'GET' && path === '/api/session') {
        return reply(200, { configured: true, canSetup: false, authenticated: hasSession, photoStorage: 'private' });
      }
      if (request.method === 'POST' && path === '/api/pin/login') {
        const { password } = await jsonBody(request, 2048);
        if (typeof password !== 'string' || !/^\d{6}$/.test(password)) throw error(400, '请输入 6 位数字密码');
        const key = Buffer.from(config.signingSecret, 'hex');
        const digest = value => createHmac('sha256', key).update('pin:' + value).digest();
        if (!timingSafeEqual(digest(password), digest(config.pin))) throw error(401, '数字密码不正确');
        return reply(200, { authenticated: true }, { 'Set-Cookie': `${cookieName}=${createSession(config)}; Path=/; HttpOnly; Secure; SameSite=Strict` });
      }
      if (!hasSession) throw error(401, '请输入密码');
      if (request.method === 'POST' && path === '/api/logout') {
        return reply(200, {}, { 'Set-Cookie': `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });
      }
      if (path === '/api/photo' && request.method === 'POST') {
        const { image } = await jsonBody(request, 4200000);
        if (typeof image !== 'string' || !/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(image) || image.length > 4000000) throw error(400, '照片格式或大小不正确');
        const bytes = Buffer.from(image.slice(image.indexOf(',') + 1), 'base64');
        if (bytes.length < 4 || bytes.length > 3000000 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) throw error(400, '照片格式或大小不正确');
        const bucket = await (await call('/storage/v1/bucket/cpweb-photos')).json();
        if (bucket.public !== false) throw error(503, '照片空间必须设为私有');
        const id = createHash('sha256').update(bytes).digest('hex');
        await call('/storage/v1/object/cpweb-photos/' + id + '.jpg', {
          method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: bytes
        });
        return reply(200, { image: 'photo:' + id });
      }
      if (path === '/api/photo' && request.method === 'GET') {
        const id = url.searchParams.get('id');
        if (!id || !photoPattern.test('photo:' + id)) throw error(400, '照片编号不正确');
        const bucket = await (await call('/storage/v1/bucket/cpweb-photos')).json();
        if (bucket.public !== false) throw error(503, '照片空间必须设为私有');
        const image = await call('/storage/v1/object/authenticated/cpweb-photos/' + id + '.jpg');
        return new Response(await image.arrayBuffer(), { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
      }
      if (path !== '/api/space') throw error(404, '找不到此功能');
      if (request.method === 'GET') {
        const rows = await (await call('/rest/v1/cpweb_space?id=eq.1&select=revision,body')).json();
        if (!Array.isArray(rows) || rows.length !== 1) throw error(503, '共享空间尚未初始化');
        const current = rows[0];
        if (request.headers.get('if-none-match') === `"${current.revision}"`) return reply(304);
        return reply(200, { revision: current.revision, data: current.body }, { ETag: `"${current.revision}"` });
      }
      if (request.method === 'PUT') {
        const input = await jsonBody(request, 4500000);
        if (!Number.isSafeInteger(input.revision) || input.revision < 0) throw error(400, '共享记录版本无效');
        const cleaned = cleanSpace(input.data);
        const rows = await (await call('/rest/v1/cpweb_space?id=eq.1&revision=eq.' + input.revision, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
          body: JSON.stringify({ revision: input.revision + 1, body: cleaned })
        })).json();
        if (!rows.length) throw error(409, '另一台设备刚更新了小家');
        return reply(200, { revision: rows[0].revision, data: rows[0].body });
      }
      throw error(405, '不支持这个操作');
    } catch (failure) {
      return reply(failure.status || 500, { error: failure.status ? failure.message : '暂时无法访问小家，请稍后再试' });
    }
  };
}

export default createHandler();
export const config = { path: ['/api/session', '/api/pin/login', '/api/logout', '/api/space', '/api/photo'] };
