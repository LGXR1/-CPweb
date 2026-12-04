const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const edge = process.env.CPWEB_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const root = path.resolve(__dirname, '..');

async function until(check, label, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await check()) return; } catch (error) { if (error.name !== 'TypeError' && error.code !== 'ENOENT') throw error; }
    await delay(80);
  }
  throw new Error(`Timed out: ${label}`);
}

async function page(debugURL) {
  const response = await fetch(`${debugURL}/json/new?about:blank`, { method: 'PUT' });
  assert.equal(response.status, 200);
  const { webSocketDebuggerUrl } = await response.json();
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const errors = [];
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject, timer } = pending.get(message.id);
    clearTimeout(timer);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP: ${method} timed out`)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const js = async expression => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await call('Runtime.enable');
  await call('Network.enable');
  await call('Network.setBlockedURLs', { urls: ['https://*', 'http://*google*'] });
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `
    const NativePeer = RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePeer { constructor(config) { super({...config, iceServers: []}); } };
  ` });
  return { call, js, errors, close: () => socket.close() };
}

const click = (tab, selector) => tab.js(`(() => {const element=document.querySelector(${JSON.stringify(selector)}); if(!element)throw Error('Missing control: '+${JSON.stringify(selector)}); element.click()})()`);
const activePage = tab => tab.js("document.querySelector('.page.active').id");
const fill = (tab, selector, value) => tab.js(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Connection: 'close', ...options.headers },
    signal: AbortSignal.timeout(8000)
  });
  const data = await response.text();
  return { status: response.status, headers: response.headers, data };
}

async function main() {
  const tempRoot = await fs.realpath(os.tmpdir());
  const profile = await fs.mkdtemp(path.join(tempRoot, 'cpweb-browser-'));
  const server = spawn(process.execPath, ['server.js'], {
    cwd: root, env: { ...process.env, PORT: '0', CPWEB_ORIGIN: '', CPWEB_DATA_DIR: path.join(profile, 'site-data') },
    windowsHide: true, stdio: ['ignore', 'pipe', 'inherit']
  });
  const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--disable-background-timer-throttling', '--remote-debugging-port=0', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
  let startupError;
  server.on('error', error => { startupError = error; });
  browser.on('error', error => { startupError = error; });
  let serverOutput = '';
  server.stdout.setEncoding('utf8').on('data', chunk => { serverOutput += chunk; });
  const tabs = [];
  try {
    let origin;
    await until(async () => {
      if (startupError) throw startupError;
      origin = serverOutput.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      return origin && (await fetch(origin)).ok;
    }, 'local website');
    let debugURL;
    await until(async () => {
      if (startupError) throw startupError;
      const output = await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8');
      debugURL = `http://127.0.0.1:${output.split(/\r?\n/)[0]}`;
      return true;
    }, 'browser startup', 12000);
    const host = await page(debugURL);
    tabs.push(host);
    await host.call('Page.navigate', { url: origin });
    await until(() => host.js("!document.querySelector('#access-form')?.hidden"), 'password setup');
    const password = '048123';
    await fill(host, '#access-password', password);
    await fill(host, '#confirm-password', password);
    await click(host, '#access-submit');
    await until(() => host.js("document.querySelector('#world-app')?.hidden === false"), 'homepage');
    assert.equal(await activePage(host), 'home');
    assert.equal(await host.js("document.querySelector('#sync-label').textContent"), '共享小家已同步');
    await click(host, '#quick-memory');
    await fill(host, '[name=title]', '   ');
    await fill(host, '[name=text]', '黄昏散步');
    await click(host, '#modal [type=submit]');
    assert.match(await host.js("document.querySelector('#modal .dialog-status.visible').textContent"), /标题/);
    await fill(host, '[name=title]', '一起看海');
    await fill(host, '[name=text]', '黄昏散步');
    await host.js(`(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const transfer = new DataTransfer();
      transfer.items.add(new File([image], 'test.png', { type: 'image/png' }));
      document.querySelector('[name=photo]').files = transfer.files;
    })()`);
    await click(host, '#modal [type=submit]');
    await until(() => host.js("document.querySelector('#memory-list').textContent.includes('一起看海')"), 'saved memory');
    assert.equal(await host.js("document.querySelector('#recent img')?.complete && document.querySelector('#recent img').naturalWidth > 0"), true, 'recent memory displays its photo');
    await click(host, '[data-page=memories]');
    await fill(host, '#memory-search', '黄昏');
    assert.match(await host.js("document.querySelector('#memory-count').textContent"), /1/);
    await click(host, '[data-edit=memory]');
    assert.equal(await host.js("document.querySelector('[name=title]').value"), '一起看海');
    await fill(host, '[name=text]', '海边散步');
    await click(host, '#modal [type=submit]');
    await until(() => host.js("!document.querySelector('#modal').open"), 'closed memory editor');
    await click(host, '[data-page=wishes]');
    await click(host, '#add-wish');
    await fill(host, '[name=title]', '一起做饭');
    await click(host, '#modal [type=submit]');
    await until(() => host.js("!!document.querySelector('[data-wish]')"), 'shared wish saved');
    await click(host, '[data-wish]');
    await until(() => host.js("document.querySelector('[data-wish]').checked && !saving"), 'wish completion saved');
    await click(host, '[data-page=dates]');
    await click(host, '#add-date');
    await fill(host, '[name=title]', '第一次见面');
    await fill(host, '[name=date]', '2025-05-20');
    await click(host, '#modal [type=submit]');
    await until(() => host.js("document.querySelector('#date-list').textContent.includes('第一次见面')"), 'anniversary');
    await click(host, '[data-page=home]');
    assert.equal(await host.js("document.querySelector('#next-date-title').textContent"), '第一次见面');
    assert.equal(await host.js("document.querySelector('#next-date-count').hidden"), false);
    await click(host, '#next-date-action');
    assert.equal(await activePage(host), 'dates');
    await host.call('Page.reload');
    await until(() => host.js("!document.querySelector('#world-app')?.hidden && document.querySelector('#date-list')?.textContent.includes('第一次见面')"), 'saved anniversary after reload');
    await click(host, '[data-page=cinema]');
    await click(host, '#apply-signal');
    assert.match(await host.js("document.querySelector('#toast').textContent"), /粘贴/);
    console.log('浏览器通过：首页、相册新增和编辑、搜索、心愿完成状态、纪念日、刷新后保存、影院空连接码提示');

    await host.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    assert.equal(await host.js('document.documentElement.scrollWidth <= innerWidth'), true);
    await host.js('history.back()');
    await until(async () => await activePage(host) === 'dates', 'browser Back returns to the previous page', 2500);
    await host.js('history.forward()');
    await until(async () => await activePage(host) === 'cinema', 'browser Forward returns to cinema');
    assert.equal(await host.js("document.querySelector('#nav [aria-current=page]').dataset.page"), 'cinema');
    assert.equal(await host.js("document.querySelector('[data-pick-movie]').tagName"), 'BUTTON');
    await click(host, '#backup-open');
    assert.equal(await host.js("document.querySelector('#pick-backup').tagName"), 'BUTTON');
    await click(host, '#backup-close');
    console.log('浏览器通过：手机宽度、前进后退、表单提示和文件按钮');

    const guest = await page(debugURL);
    tabs.push(guest);
    await guest.call('Page.navigate', { url: `${origin}/#cinema` });
    await until(() => guest.js("document.querySelector('#world-app')?.hidden === false"), 'guest cinema');
    const signal = tab => tab.js("document.querySelector('#signal-output').value");
    const connected = tab => tab.js("document.querySelector('#connection-status').textContent.startsWith('已连接')");
    await click(host, '#create-offer');
    await until(() => signal(host), 'offer', 15000).catch(async error => {
      throw new Error(`${error.message}; ${await host.js("[document.querySelector('#connection-status').textContent, document.querySelector('#toast').textContent, peer?.signalingState, peer?.iceGatheringState].join(' / ')")}`);
    });
    await fill(guest, '#signal-input', await signal(host));
    await click(guest, '#apply-signal');
    await until(() => signal(guest), 'answer', 15000);
    await fill(host, '#signal-input', await signal(guest));
    await click(host, '#apply-signal');
    await until(async () => (await connected(host)) && (await connected(guest)), 'peer connection', 12000);

    const media = (await fs.readFile(path.join(__dirname, 'cinema-fixture.webm'))).toString('base64');
    for (const tab of [host, guest]) {
      await tab.call('Page.bringToFront');
      await tab.js(`(() => {
        const transfer = new DataTransfer();
        const bytes = Uint8Array.from(atob(${JSON.stringify(media)}), char => char.charCodeAt(0));
        transfer.items.add(new File([bytes], 'test.webm', { type: 'video/webm' }));
        const input = document.querySelector('#movie-file');
        document.querySelector('#video').preload = 'auto';
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await until(() => tab.js("document.querySelector('#video').readyState >= 1"), 'local movie metadata').catch(async error => {
        throw new Error(`${error.message}; ${await tab.js("(async()=>[video.readyState, video.networkState, video.error?.message, document.visibilityState, video.canPlayType('video/webm; codecs=vp8'), await (await fetch(video.src)).blob().then(b=>b.size)].join(' / '))()")}`);
      });
    }
    await host.js("document.querySelector('#video').play()");
    await until(() => guest.js("!document.querySelector('#video').paused"), 'synchronized play');
    await delay(450);
    await guest.js("document.querySelector('#video').pause()");
    await until(() => host.js("document.querySelector('#video').paused"), 'synchronized pause');
    await delay(400);
    await host.js("document.querySelector('#video').currentTime=3");
    await until(() => guest.js("Math.abs(document.querySelector('#video').currentTime-3)<.15"), 'synchronized seeking');
    await click(host, '#mic-button');
    await until(() => host.js("document.querySelector('#mic-button').getAttribute('aria-pressed')==='true'"), 'microphone enabled');
    await until(() => guest.js(`(async()=>[...(await peer.getStats()).values()].some(report=>report.type==='inbound-rtp'&&report.kind==='audio'&&report.bytesReceived>0))()`), 'received audio packets');
    await guest.js("window.testMovie=document.querySelector('#video').src");
    await host.js("window.testTrack=mic.getAudioTracks()[0]");
    await click(guest, '#leave-room');
    await until(() => host.js("document.querySelector('#connection-status').textContent==='连接已断开'"), 'remote disconnection');
    assert.equal(await host.js("window.testTrack.readyState"), 'ended');
    assert.equal(await guest.js("document.querySelector('#video').src===window.testMovie"), true);
    assert.equal(await guest.js("document.querySelector('#signal-output').value"), '');
    console.log('浏览器通过：双标签页影院、本地播放、双向播放与暂停、进度同步、模拟语音流和断开后释放麦克风');
    await host.call('Page.bringToFront');
    assert.equal((await request(origin + '/api/space')).status, 401);
    const isShared = tab => tab.js("!document.querySelector('#world-app').hidden && document.querySelector('#shared-account').textContent==='退出登录'");
    await until(() => isShared(host), 'shared space');
    await host.js(`(() => {
      const local = structuredClone(data);
      local.wishes.push({id:'local-import',title:'一起看星星',done:false});
      localStorage.setItem('little-world-v1', JSON.stringify(local));
    })()`);
    await click(host, '#backup-open');
    await host.js("window.confirm = () => true");
    await click(host, '#import-local');
    await until(() => host.js("!document.querySelector('#backup-dialog').open"), 'import local history');

    const secondLogin = await request(origin + '/api/pin/login', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    assert.equal(secondLogin.status, 200);
    const cookie = secondLogin.headers.get('set-cookie').split(';')[0];
    const getShared = async () => {
      const response = await request(origin + '/api/space', { headers: { Cookie: cookie } });
      assert.equal(response.status, 200);
      return JSON.parse(response.data);
    };
    const imported = await getShared();
    assert.equal(imported.data.memories[0].text, '海边散步');
    assert.match(imported.data.memories[0].image, /^data:image\/jpeg;base64,/);
    assert.equal(imported.data.wishes[0].done, true);
    assert.ok(imported.data.wishes.some(wish => wish.title === '一起看星星'));
    assert.equal(imported.data.dates[0].title, '第一次见面');
    const secondSave = body => request(origin + '/api/space', {
      method: 'PUT',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    await click(host, '[data-page=wishes]');
    await click(host, '#add-wish');
    await fill(host, '#modal [name=title]', '一起去旅行');
    const update = structuredClone(imported);
    update.data.dates[0].title = '改好的纪念日';
    assert.equal((await secondSave(update)).status, 200);
    await click(host, '#modal [type=submit]');
    await until(() => host.js("!document.querySelector('#modal').open"), 'merge concurrent unrelated changes');
    assert.equal((await secondSave(update)).status, 409);
    const combined = await getShared();
    assert.equal(combined.data.dates[0].title, '改好的纪念日');
    assert.ok(combined.data.wishes.some(wish => wish.title === '一起去旅行'));
    const crossSite = await request(origin + '/api/space', {
      method: 'PUT', headers: { Origin: 'https://example.invalid', Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(combined)
    });
    assert.equal(crossSite.status, 403);
    await click(host, '[data-page=dates]');
    await click(host, '[data-edit=date]');
    await fill(host, '#modal [name=title]', '电脑上的编辑草稿');
    const newer = structuredClone(combined);
    newer.data.dates[0].title = '另一设备的新标题';
    assert.equal((await secondSave(newer)).status, 200);
    await click(host, '#modal [type=submit]');
    await until(() => host.js("document.querySelector('#modal .dialog-status.visible')?.textContent.includes('同一条')"), 'same record conflict');
    assert.equal(await host.js("document.querySelector('#modal [name=title]').value"), '电脑上的编辑草稿');
    assert.equal((await getShared()).data.dates[0].title, '另一设备的新标题');
    await click(host, '#modal-close');
    await click(host, '#shared-account');
    await until(() => host.js("!document.querySelector('#access-form').hidden"), 'logged out');
    assert.equal((await getShared()).revision, combined.revision + 1);
    await fill(host, '#access-password', password);
    await click(host, '#access-submit');
    await until(() => isShared(host), 'log in to shared account');
    assert.match(await host.js("document.querySelector('#wish-list').textContent"), /一起去旅行/);
    assert.equal(await host.js("document.querySelector('#sync-status').dataset.state"), 'ready');
    const latestState = await getShared();
    latestState.data.dates[0].title = '同步后的纪念日';
    assert.equal((await secondSave(latestState)).status, 200);
    await click(host, '[data-page=home]');
    await click(host, '#sync-now');
    await until(() => host.js("document.querySelector('#next-date-title').textContent==='同步后的纪念日'"), 'manual sync refreshes anniversary');
    await host.call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await until(() => host.js("document.querySelector('#sync-status').dataset.state==='offline'"), 'offline sync status');
    assert.equal(await host.js("document.querySelector('#next-date-title').textContent"), '同步后的纪念日');
    await host.call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await until(() => host.js("document.querySelector('#sync-status').dataset.state==='ready'"), 'sync status after reconnect');
    console.log('共享通过：设置六位密码、本机记录导入、独立会话读写、并行编辑、未登录保护、退出和重新登录');
    console.log('首页与同步状态通过：快速新增回忆、下一次纪念日、手动同步、断网与重新连接');
    assert.deepEqual(host.errors, []);
    assert.deepEqual(guest.errors, []);
  } finally {
    tabs.forEach(tab => tab.close());
    browser.kill();
    server.kill();
    const resolvedProfile = await fs.realpath(profile).catch(() => null);
    if (resolvedProfile && path.dirname(resolvedProfile) === tempRoot && path.basename(resolvedProfile).startsWith('cpweb-browser-')) {
      await fs.rm(resolvedProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {});
    }
  }
}

main().then(
  () => process.stdout.write('', () => process.exit(0)),
  error => process.stderr.write(error.message + '\n', () => process.exit(1))
);
