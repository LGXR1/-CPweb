const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createSharedSpace } = require('./shared-space');
const base = path.join(__dirname, 'dist');
const types = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8'};
const port = Number(process.env.PORT || 4173);
const shared = createSharedSpace({
  directory: process.env.CPWEB_DATA_DIR || path.join(__dirname, 'data'),
  publicOrigin: process.env.CPWEB_ORIGIN
});
const server = http.createServer((req,res)=>{
  const origin = shared.expectedOrigin(req);
  if (!origin) { res.writeHead(421).end('Wrong host'); return; }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400).end('Bad request'); return; }
  if (pathname.startsWith('/api/')) {
    void shared.handle(req, res, pathname, origin);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  const requested = path.resolve(base, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (requested !== base && !requested.startsWith(base + path.sep)) { res.writeHead(403).end('Forbidden'); return; }
  fs.readFile(requested, (err, body)=>{
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, {'Content-Type':types[path.extname(requested)] || 'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});
    res.end(body);
  });
});
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`有你的小世界：打开 ${url}`);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const { execFile } = require('node:child_process');
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, error => {
      if (error) console.error(`无法自动打开浏览器，请手动访问 ${url}`);
    });
  }
});
