import { publicAssets } from './public-assets.mjs';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostname } from 'node:os';
import { SessionStore } from './sessions.mjs';
import { findAgent } from './native.mjs';
import { AccessControl } from './access.mjs';
import { listProjects, createProject } from './projects.mjs';
import { InputErrors } from './input-errors.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const mime = { '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const assets = publicAssets;
export async function reservePocketPort(port) {
  const server=http.createServer((req,res)=>{res.writeHead(503,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify({code:'POCKET_STARTING',error:'포켓을 시작하고 있어요. 잠시 뒤 다시 연결하세요.'}));});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});return server;
}

export function createPocketServer({ stateDir = join(root, '.local'), store, publicOrigin = process.env.POCKET_PUBLIC_ORIGIN || '', pollMs = 1600, transport = 'sse', credentialProvider, storage, requireChannel = false, httpServer } = {}) {
  mkdirSync(stateDir, { recursive: true });
  const authFile = join(stateDir, 'auth.json');
  const access = new AccessControl({ file: authFile, origin: publicOrigin || 'http://localhost', credentials: credentialProvider, storage });
  const privacyFile = join(stateDir, 'privacy.json');
  const privacy = existsSync(privacyFile) ? storage ? storage.read(privacyFile) : JSON.parse(readFileSync(privacyFile, 'utf8')) : { saveHistory: false };
  const sessions = store || new SessionStore({ stateFile: join(stateDir, 'sessions.json'), storage, privacy });
  const inputErrors = new InputErrors(join(stateDir, 'input-errors.json'), storage);
  function setPrivacy(next) { if (typeof next.saveHistory !== 'boolean') throw new Error('기록 저장 설정을 확인하세요.'); privacy.saveHistory = next.saveHistory; if (storage) storage.write(privacyFile, privacy); else writeFileSync(privacyFile, JSON.stringify(privacy)); sessions.privacy = privacy; sessions.save(); }
  const clients = new Set(), attempts = new Map(); let polling = false, version = 0;
  const instance = randomBytes(12).toString('hex');
  const snapshot = d => ({ sessions: sessions.list().filter(s => d.sessionIds.includes(s.id)), machine: hostname(), transport, permissions: { role: d.role, canLaunch: d.canLaunch, projects: d.projects, allowSubfolders: Boolean(d.allowSubfolders), revision: d.policyRevision || '', savedAt: d.policySavedAt || null } });
  const notify = () => { version++; for (const client of clients) { const d = access.device(client.token); if (!d) client.res.end(); else client.res.write(`event: state\ndata: ${JSON.stringify(snapshot(d))}\n\n`); } };
  sessions.onChange = notify; access.onChange = notify;
  const knownHosts = new Set(['localhost', '127.0.0.1', '[::1]', hostname().toLowerCase()]);
  function setPublicOrigin(value) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('외부 주소는 HTTPS origin이어야 합니다.');
    if (publicOrigin) knownHosts.delete(new URL(publicOrigin).hostname.toLowerCase());
    publicOrigin = url.origin;
    access.setOrigin(publicOrigin);
    knownHosts.add(url.hostname.toLowerCase());
    version++;
  }
  if (publicOrigin) setPublicOrigin(publicOrigin);
  const json = (res, status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
  async function body(req) {
    if (!(req.headers['content-type'] || '').startsWith('application/json')) throw Object.assign(new Error('JSON 요청이 필요합니다.'), { status: 415 });
    let data = '';
    for await (const chunk of req) { data += chunk; if (Buffer.byteLength(data) > 40_000) throw Object.assign(new Error('요청이 너무 큽니다.'), { status: 413 }); }
    try { return JSON.parse(data); } catch { throw new Error('요청 내용을 읽지 못했습니다.'); }
  }
  const cookie = (req, name) => (req.headers.cookie || '').split(';').map(c => c.trim()).find(c => c.startsWith(name + '='))?.slice(name.length + 1) || '';
  const setCookie = (res, name, value, age) => res.setHeader('Set-Cookie', `${name}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${publicOrigin ? '; Secure' : ''}`);
  function rate(req) { const key = req.socket.remoteAddress, now = Date.now(); let entry = attempts.get(key); if (!entry || now - entry.at > 60000) { entry = { at: now, count: 0 }; attempts.set(key, entry); } if (++entry.count > 24) throw Object.assign(new Error('잠시 뒤 다시 시도하세요.'), { status: 429 }); }
  function originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    return origin === `http://${req.headers.host}` || origin === `https://${req.headers.host}` || (publicOrigin && origin === new URL(publicOrigin).origin);
  }
  const server = httpServer || http.createServer();server.removeAllListeners('request');server.on('request',async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const host = new URL(`http://${req.headers.host || 'invalid'}`).hostname.toLowerCase();
      const localAddress = req.socket.localAddress?.replace(/^::ffff:/, '');
      if (!knownHosts.has(host) && host !== localAddress) return json(res, 403, { error: '허용되지 않은 호스트입니다. POCKET_PUBLIC_ORIGIN을 확인하세요.' });
      if (!originAllowed(req)) return json(res, 403, { error: '다른 사이트에서 보낸 요청은 허용되지 않습니다.' });
      const url = new URL(req.url, 'http://localhost'); const path = url.pathname;
      if (req.method === 'GET' && assets[path]) {
        const file = assets[path]; const ext = file.slice(file.lastIndexOf('.'));
        res.writeHead(200, { 'Content-Type': mime[ext] }); return res.end(readFileSync(join(root, 'public', file)));
      }
      if (req.method === 'GET' && path === '/healthz') return json(res, 200, { ok: true, app: 'agent-pocket', instance, transport });
      const channelId = String(req.headers['x-pocket-channel'] || '');
      if (requireChannel && !/^[A-Za-z0-9_-]{80,200}$/.test(channelId)) return json(res, 403, { error: '암호화 기기 연결이 필요합니다.', code: 'SECURE_CHANNEL_REQUIRED' });
      if (req.method === 'POST' && path === '/api/pair') {
        rate(req);
        const input = await body(req);
        const result = await access.claim(input.ticket, input.name, channelId); setCookie(res, 'pocket_pending', result.pendingToken, 900);
        const { pendingToken, ...view } = result; return json(res, 200, view);
      }
      if (req.method === 'POST' && path === '/api/pair/credential') { rate(req); return json(res, 200, await access.finishRegistration(cookie(req, 'pocket_pending'), (await body(req)).response)); }
      if (req.method === 'GET' && path === '/api/pair/status') { const result = access.pendingStatus(cookie(req, 'pocket_pending')); if (result.sessionToken) setCookie(res, 'pocket', result.sessionToken, 3600); const { sessionToken, ...view } = result; return json(res, 200, view); }
      if (req.method === 'POST' && path === '/api/auth/options') { rate(req); return json(res, 200, await access.loginOptions(channelId)); }
      if (req.method === 'POST' && path === '/api/auth/verify') { rate(req); const input = await body(req); const result = await access.login(input.id, input.response, channelId); if (typeof result === 'object') { setCookie(res, 'pocket_pending', result.pendingToken, 900); const { pendingToken, ...view } = result; return json(res, 200, view); } setCookie(res, 'pocket', result, 3600); return json(res, 200, { ok: true }); }
      const currentToken = cookie(req, 'pocket'), currentDevice = access.device(currentToken);
      if (!currentDevice) return json(res, 401, { error: '패스키로 연결하거나 노트북의 새 QR로 등록하세요.' });
      if (requireChannel && currentDevice.channelId !== channelId) return json(res, 401, { error: '이 기기 키의 연결을 노트북에서 승인해 주세요.' });
      if (req.method === 'POST' && path === '/api/permissions/ack') { access.acknowledgePolicy(currentDevice, (await body(req)).revision); return json(res, 200, { ok: true }); }
      if (req.method === 'POST' && path === '/api/logout') {
        access.logout(currentToken);
        for (const c of clients) if (c.token === currentToken) c.res.end();
        res.setHeader('Set-Cookie', 'pocket=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return json(res, 200, { ok: true });
      }
      if (req.method === 'GET' && path === '/api/state') {
        const etag = `\"${instance}-${version}\"`;
        res.setHeader('ETag', etag);
        if (req.headers['if-none-match'] === etag) { res.writeHead(304); return res.end(); }
        return json(res, 200, { ...snapshot(currentDevice), agents: { codex: Boolean(findAgent('codex')), claude: Boolean(findAgent('claude')) } });
      }
      if (req.method === 'GET' && path === '/api/events') {
        if (clients.size >= 20) return json(res, 429, { error: '연결 수가 너무 많습니다.' });
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(`event: state\ndata: ${JSON.stringify(snapshot(currentDevice))}\n\n`);
        const client = { res, token: currentToken }; clients.add(client);
        const timer = setInterval(() => { if (!access.device(currentToken)) res.end(); else res.write(': heartbeat\n\n'); }, 15000);
        req.on('close', () => { clearInterval(timer); clients.delete(client); }); return;
      }
      if (path === '/api/processes' || path === '/api/sessions/attach') return json(res, 403, { error: '기존 터미널 연결은 노트북 관리 화면에서 허용하세요.' });
      if (req.method === 'POST' && path === '/api/projects/list') return json(res, 200, listProjects(access, currentDevice, (await body(req)).path));
      if (req.method === 'POST' && path === '/api/projects/create') { const input = await body(req); return json(res, 200, createProject(access, currentDevice, input.parent, input.name)); }
      if (req.method === 'POST' && path === '/api/sessions/launch') { const input = await body(req); const cwd = access.allowLaunch(currentDevice, input.cwd); const result = await sessions.launch({ ...input, cwd }); access.addSession(currentDevice, result.id); return json(res, 200, result); }
      const match = path.match(/^\/api\/sessions\/([a-f0-9-]+)(\/input|\/refresh|\/receipt)?$/);
      if (match && req.method==='GET' && match[2]==='/receipt') { access.allow(currentDevice,match[1],true); return json(res,200,sessions.receipt(match[1],url.searchParams.get('id'))); }
      if (match && req.method==='POST' && match[2]==='/receipt') { access.allow(currentDevice,match[1],true); return json(res,200,await sessions.acknowledgeReceipt(match[1],await body(req),{authorize:()=>access.allow(access.device(currentToken),match[1],true)})); }
      if (match && req.method === 'POST' && match[2] === '/input') { access.allow(currentDevice, match[1], true); const input=await body(req); if(requireChannel && (typeof input.requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(input.requestId)))throw Object.assign(new Error('전송 보호 기능이 갱신됐습니다. 앱을 업데이트한 뒤 다시 보내세요.'),{status:428,code:'CLIENT_UPDATE_REQUIRED'});return json(res, 200, await sessions.input(match[1], input,{authorize:()=>access.allow(access.device(currentToken),match[1],true)})); }
      if (match && req.method === 'POST' && match[2] === '/refresh') { access.allow(currentDevice, match[1]); return json(res, 200, await sessions.refresh(match[1])); }
      if (match && req.method === 'DELETE' && !match[2]) { access.allow(currentDevice, match[1], true); await sessions.detach(match[1]); return json(res, 200, { ok: true }); }
      json(res, 404, { error: '요청한 경로를 찾지 못했습니다.' });
    } catch (error) {
      const input = new URL(req.url, 'http://localhost').pathname.match(/^\/api\/sessions\/([a-f0-9-]+)\/input$/);
      if (input && req.method === 'POST') { const failure = inputErrors.record(error, sessions.list().find(s => s.id === input[1])); return json(res, failure.status, { error: failure.message, code: failure.code, reference: failure.reference }); }
      json(res, error.status || (error.message.startsWith('STALE_SCREEN') ? 409 : 400), { error: error.message });
    }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000;
  const poll = setInterval(async () => {
    if (polling) return; polling = true;
    try { for (const s of sessions.list()) await sessions.refresh(s.id); }
    finally { polling = false; }
    for (const [key, entry] of attempts) if (Date.now() - entry.at > 60_000) attempts.delete(key);
  }, pollMs);
  poll.unref();
  return { server, store: sessions, access, inputErrors, privacy, storageEncrypted: Boolean(storage?.encrypted), setPrivacy, instance, setPublicOrigin, close: async () => { clearInterval(poll); for (const c of clients) c.res.end(); server.closeIdleConnections(); await new Promise(resolve => server.close(resolve)); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) { console.error('Start with start.cmd or npm start: the protected connector is required.'); process.exitCode = 1; }
