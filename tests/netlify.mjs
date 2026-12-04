import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createHandler } from '../netlify/functions/space.mjs';

const env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test_only',
  CPWEB_PIN: '012345',
  CPWEB_SESSION_SECRET: randomBytes(32).toString('hex'),
  CPWEB_SITE_ORIGIN: 'https://example.netlify.app'
};
let revision = 0, body = null, isPublic = false;
const photos = new Map();
const json = data => Response.json(data);

async function supabase(url, options) {
  assert.equal(options.headers.apikey, env.SUPABASE_SECRET_KEY);
  const path = new URL(url).pathname;
  if (path === '/storage/v1/bucket/cpweb-photos') return json({ public: isPublic });
  if (path.startsWith('/storage/v1/object/authenticated/cpweb-photos/')) {
    const photo = photos.get(path.split('/').at(-1));
    return photo ? new Response(photo) : new Response('missing', { status: 404 });
  }
  if (path.startsWith('/storage/v1/object/cpweb-photos/')) {
    photos.set(path.split('/').at(-1), Buffer.from(options.body));
    return json({ ok: true });
  }
  if (path === '/rest/v1/cpweb_space') {
    if (!options.method) return json([{ revision, body }]);
    const previous = Number(new URL(url).searchParams.get('revision').slice(3));
    if (previous !== revision) return json([]);
    ({ revision, body } = JSON.parse(options.body));
    return json([{ revision, body }]);
  }
  throw new Error('Unexpected Supabase request');
}

const handler = createHandler(env, supabase);
async function request(path, { method = 'GET', data, cookie, origin = env.CPWEB_SITE_ORIGIN, extra = {} } = {}) {
  const headers = { origin, ...extra };
  if (data !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  return handler(new Request(env.CPWEB_SITE_ORIGIN + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) }));
}

const status = await request('/api/session');
assert.deepEqual(await status.json(), { configured: true, canSetup: false, authenticated: false, photoStorage: 'private' });
assert.equal((await request('/api/space')).status, 401);
assert.equal((await request('/api/pin/login', { method: 'POST', data: { password: '012345' }, origin: 'https://other.example' })).status, 403);
assert.equal((await request('/api/pin/login', { method: 'POST', data: { password: '12345' } })).status, 400);
const login = await request('/api/pin/login', { method: 'POST', data: { password: '012345' } });
assert.equal(login.status, 200);
const cookie = login.headers.get('set-cookie').split(';')[0];
assert.match(login.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/);
assert.doesNotMatch(login.headers.get('set-cookie'), /Max-Age|Expires/i, 'login cookie lasts only for the browser session');
assert.match((await request('/api/logout', { method: 'POST', cookie })).headers.get('set-cookie'), /Max-Age=0/);
assert.equal((await request('/api/space', { cookie: cookie + 'x' })).status, 401);
const image = 'data:image/jpeg;base64,/9j/2Q==';
const upload = await request('/api/photo', { method: 'POST', cookie, data: { image } });
assert.equal(upload.status, 200);
const photo = (await upload.json()).image;
const picture = await request('/api/photo?id=' + photo.slice(6), { cookie });
assert.deepEqual(Buffer.from(await picture.arrayBuffer()), Buffer.from([255, 216, 255, 217]));
isPublic = true;
assert.equal((await request('/api/photo?id=' + photo.slice(6), { cookie })).status, 503);
isPublic = false;
const document = { start: '', note: 'hello', memories: [{ id: 'm', title: 'photo', date: '2026-01-01', text: 'story', image: photo }], wishes: [], dates: [] };
assert.equal((await request('/api/space', { method: 'PUT', cookie, data: { revision: 0, data: document } })).status, 200);
assert.equal((await request('/api/space', { method: 'PUT', cookie, data: { revision: 0, data: document } })).status, 409);
assert.equal((await request('/api/space', { cookie, extra: { 'if-none-match': '"1"' } })).status, 304);
assert.deepEqual((await (await request('/api/space', { cookie })).json()).data, document);
for (let i = 0; i < 8; i++) assert.equal((await request('/api/pin/login', { method: 'POST', data: { password: '999999' } })).status, 401);
assert.equal((await request('/api/pin/login', { method: 'POST', data: { password: '012345' } })).status, 200);
const changedPin = createHandler({ ...env, CPWEB_PIN: '111111' }, supabase);
assert.equal((await changedPin(new Request(env.CPWEB_SITE_ORIGIN + '/api/space', { headers: { cookie } }))).status, 401);
const derived = createHandler({ ...env, CPWEB_SESSION_SECRET: undefined }, supabase);
const derivedLogin = await derived(new Request(env.CPWEB_SITE_ORIGIN + '/api/pin/login', {
  method: 'POST', headers: { origin: env.CPWEB_SITE_ORIGIN, 'content-type': 'application/json' },
  body: JSON.stringify({ password: '012345' })
}));
assert.equal(derivedLogin.status, 200);
const derivedCookie = derivedLogin.headers.get('set-cookie').split(';')[0];
assert.equal((await derived(new Request(env.CPWEB_SITE_ORIGIN + '/api/space', { headers: { cookie: derivedCookie } }))).status, 200);
console.log('Netlify 接口通过：密码、多次尝试、跨站防护、私有照片、并发冲突和会话校验');
