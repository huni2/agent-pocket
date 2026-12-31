import http from 'node:http';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { desktopPage } from './desktop-page.mjs';
import { pairingUrl } from './pairing-qr.mjs';
const digest = value => createHash('sha256').update(String(value)).digest();
export async function createDesktop({ app, origin, relayOrigin, port = 4319, notebookKey, getConnectionStatus = () => 'local' }) {
  const cap = randomBytes(32).toString('base64url'), capHash = digest(cap), cookieToken = randomBytes(32).toString('base64url'), cookieHash = digest(cookieToken), nonce = randomBytes(18).toString('base64url');
  const equal = (a, b) => timingSafeEqual(digest(a), b);
  let localOrigin = `http://127.0.0.1:${port}`, actualPort = port;
  const json = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`);
    try {
      if (req.headers.host !== `127.0.0.1:${actualPort}` || (req.headers.origin && req.headers.origin !== localOrigin)) return json(res, 403, { error: '노트북의 로컬 관리 화면에서만 사용할 수 있습니다.' });
      const path = new URL(req.url, localOrigin).pathname;
      if (path === '/' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(desktopPage(nonce)); }
      let body = {};
      if (req.method === 'POST') { if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON required' }); let raw = ''; for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 20000) return json(res, 413, { error: '요청이 너무 큽니다.' }); } body = JSON.parse(raw); }
      if (path === '/api/auth' && req.method === 'POST') { if (!equal(body.cap, capHash)) return json(res, 401, { error: '관리 화면을 다시 열어주세요.' }); res.setHeader('Set-Cookie', `pocket_admin=${cookieToken}; HttpOnly; SameSite=Strict; Path=/`); return json(res, 200, { ok: true }); }
      const token = (req.headers.cookie || '').split(';').map(c => c.trim()).find(c => c.startsWith('pocket_admin='))?.slice(13);
      if (!token || !equal(token, cookieHash)) return json(res, 401, { error: 'show-qr.cmd로 관리 화면을 열어주세요.' });
      if (path === '/api/status' && req.method === 'GET') return json(res, 200, { ...app.access.publicState(), privacy: { ...app.privacy, encrypted: app.storageEncrypted, encryptedTransport: Boolean(notebookKey), keyFingerprint: notebookKey ? createHash('sha256').update(notebookKey).digest('hex').slice(0, 16).match(/.{4}/g).join(' ') : '' }, connection: getConnectionStatus(), inputErrors: app.inputErrors?.items || [], sessions: app.store.list().map(({ id, name, agent, pid }) => ({ id, name, agent, pid })) });
      if (path === '/api/qr' && req.method === 'POST') { const ticket = app.access.issueTicket(); const image = await QRCode.toDataURL(pairingUrl(origin, ticket.ticket, notebookKey, relayOrigin), { width: 600, margin: 4, errorCorrectionLevel: 'M' }); return json(res, 200, { image, expiresAt: ticket.expiresAt }); }
      if (path === '/api/privacy' && req.method === 'POST') { app.setPrivacy(body); return json(res, 200, { ok: true }); }
      if (path === '/api/history/clear' && req.method === 'POST') { app.store.clearHistory(); return json(res, 200, { ok: true }); }
      if (path === '/api/processes' && req.method === 'GET') return json(res, 200, { processes: await app.store.discover() });
      if (path === '/api/attach' && req.method === 'POST') return json(res, 200, await app.store.attach(body));
      if (path === '/api/decide' && req.method === 'POST') { const ids = new Set(app.store.list().map(s => s.id)); if ((body.policy?.sessionIds || []).some(id => !ids.has(id))) throw new Error('공유할 세션을 다시 확인하세요.'); app.access.decide(body.id, body.approve === true, body.policy); return json(res, 200, { ok: true }); }
      if (path === '/api/policy' && req.method === 'POST') { const ids = new Set(app.store.list().map(s => s.id)); if ((body.policy?.sessionIds || []).some(id => !ids.has(id))) throw new Error('공유할 세션을 다시 확인하세요.'); app.access.setPolicy(body.id, body.policy); return json(res, 200, { ok: true }); }
      if (path === '/api/revoke' && req.method === 'POST') { app.access.revoke(body.id); return json(res, 200, { ok: true }); }
      if (path === '/api/enabled' && req.method === 'POST') { app.access.setEnabled(body.enabled); return json(res, 200, { ok: true }); }
      return json(res, 404, { error: 'Not found' });
    } catch (e) { json(res, e.status || 400, { error: e.message }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  actualPort = server.address().port; localOrigin = `http://127.0.0.1:${actualPort}`;
  return { url: `${localOrigin}/#admin=${cap}`, server, close: () => new Promise(resolve => server.close(resolve)) };
}
