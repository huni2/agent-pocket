import { publicAssets } from '../src/public-assets.mjs';
import { DurableObject } from 'cloudflare:workers';
import { timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
const ASSET_PATHS = new Set(Object.keys(publicAssets));
const REQUEST_HEADERS = ['content-type', 'cookie', 'origin', 'if-none-match'];
const RESPONSE_HEADERS = new Set(['content-type', 'set-cookie', 'etag', 'cache-control', 'content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy']);
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const offline = () => json({ error: '노트북 연결이 끊겼습니다. 노트북에서 포켓을 실행한 뒤 다시 접속하세요.' }, 503);
function connectorAuthorized(request, env) {
  const protocols = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(s => s.trim());
  const expected = env.CONNECTOR_SECRET, token = protocols[0] === 'pocket-v1' ? protocols[1] : '';
  return typeof expected === 'string' && expected.length >= 32 && typeof token === 'string' && token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url), origin = request.headers.get('Origin');
    if (url.pathname === '/_relay/connect') {
      if (!connectorAuthorized(request, env)) return json({ error: '연결 권한이 없습니다.' }, 401);
    } else {
      if (origin && origin !== url.origin && origin !== env.APP_ORIGIN) return json({ error: '다른 사이트의 요청은 허용되지 않습니다.' }, 403);
      if (request.method === 'OPTIONS' && url.pathname === '/_secure' && origin === env.APP_ORIGIN) return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600', 'Vary': 'Origin' } });
      if (url.pathname.startsWith('/api/')) return json({ error: '암호화 연결이 필요합니다. 앱을 업데이트하세요.', code: 'SECURE_CHANNEL_REQUIRED' }, 426);
      if (url.pathname.startsWith('/_relay/') && url.pathname !== '/_relay/status') return json({ error: 'Not found' }, 404);
    }
    if (request.method === 'GET' && ASSET_PATHS.has(url.pathname)) {
      const asset = await env.ASSETS.fetch(request), response = new Response(asset.body, asset);
      response.headers.set('Cache-Control', 'no-cache');
      response.headers.set('X-Content-Type-Options', 'nosniff'); response.headers.set('X-Frame-Options', 'DENY'); response.headers.set('Referrer-Policy', 'no-referrer');
      response.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      return response;
    }
    const relayed = await env.RELAY.get(env.RELAY.idFromName('owner')).fetch(request);
    if (url.pathname === '/_secure' && origin && origin === env.APP_ORIGIN) { const response = new Response(relayed.body, relayed); response.headers.set('Access-Control-Allow-Origin', origin); response.headers.set('Vary', 'Origin'); return response; }
    return relayed;
  }
};
export class PocketRelay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.pending = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('pocket-ping', 'pocket-pong'));
  }
  connector() { return this.ctx.getWebSockets('connector').find(socket => socket.readyState === 1); }
  cancelPending(socket) {
    for (const [id, pending] of this.pending) if (!socket || pending.socket === socket) { clearTimeout(pending.timer); pending.resolve(offline()); this.pending.delete(id); }
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/_relay/connect') {
      if (!connectorAuthorized(request, this.env)) return json({ error: '연결 권한이 없습니다.' }, 401);
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'WebSocket required' }, 426);
      const [client, server] = Object.values(new WebSocketPair());
      this.cancelPending();
      for (const old of this.ctx.getWebSockets('connector')) try { old.close(1012, 'Connector replaced'); } catch {}
      this.ctx.acceptWebSocket(server, ['connector']); server.serializeAttachment({ connectedAt: Date.now() });
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'pocket-v1' } });
    }
    if (url.pathname === '/_relay/status') return json({ online: Boolean(this.connector()) });
    if (!['GET', 'POST', 'DELETE', 'HEAD'].includes(request.method)) return json({ error: 'Method not allowed' }, 405);
    const socket = this.connector(); if (!socket) return offline();
    if (this.pending.size >= 24) return json({ error: '요청이 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
    let body = '';
    if (request.body) {
      const reader = request.body.getReader(), decoder = new TextDecoder(); let bytes = 0;
      while (true) {
        const chunk = await reader.read(); if (chunk.done) break;
        bytes += chunk.value.length;
        if (bytes > 100000) { await reader.cancel(); return json({ error: '요청이 너무 큽니다.' }, 413); }
        body += decoder.decode(chunk.value, { stream: true });
      }
      body += decoder.decode();
    }
    const headers = {}; for (const key of REQUEST_HEADERS) if (request.headers.has(key)) headers[key] = request.headers.get(key);
    const id = crypto.randomUUID();
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve(json({ error: '노트북 응답 시간이 초과됐습니다. 전송 결과를 확인한 뒤 다시 시도하세요.' }, 504)); }, 18000);
      this.pending.set(id, { resolve, timer, socket });
      try { socket.send(JSON.stringify({ type: 'request', id, method: request.method, path: url.pathname + url.search, headers, body })); }
      catch { clearTimeout(timer); this.pending.delete(id); resolve(offline()); }
    });
  }
  webSocketMessage(socket, message) {
    if (typeof message !== 'string' || message.length > 8000000) { socket.close(1009, 'Invalid frame'); return; }
    let frame; try { frame = JSON.parse(message); } catch { return; }
    if (frame.type !== 'response') return;
    const pending = this.pending.get(frame.id); if (!pending || pending.socket !== socket) return;
    clearTimeout(pending.timer); this.pending.delete(frame.id);
    try {
      if (!Number.isInteger(frame.status) || frame.status < 200 || frame.status > 599) throw new Error('Invalid response');
      const headers = new Headers();
      for (const [key, value] of frame.headers || []) if (RESPONSE_HEADERS.has(key.toLowerCase())) headers.append(key, value);
      headers.set('Cache-Control', 'no-store');
      const body = [204, 205, 304].includes(frame.status) ? null : Buffer.from(frame.body || '', 'base64');
      pending.resolve(new Response(body, { status: frame.status, headers }));
    } catch { pending.resolve(json({ error: '노트북 응답을 읽지 못했습니다.' }, 502)); }
  }
  webSocketClose(socket, code, reason) {
    this.cancelPending(socket);
    try { if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) socket.close(code, reason); else socket.close(); } catch {}
  }
  webSocketError(socket) { this.cancelPending(socket); try { socket.close(1011, 'Connection error'); } catch {} }
}
