import { newIdentity, exportIdentity, restoreIdentity, channelKeys, seal, unseal } from '../public/channel.js';
import { protectedMaterial } from './protected-store.mjs';
import { localRelayResponse } from './relay-client.mjs';
export async function loadNotebookIdentity(directory) { const saved = await protectedMaterial(directory, 'channel-identity', async () => exportIdentity(await newIdentity(true))); return restoreIdentity(saved.pkcs8, saved.publicKey); }
const outer = (frame, status, data) => ({ type: 'response', id: frame.id, status, headers: [['content-type', 'application/json; charset=utf-8'], ['cache-control', 'no-store']], body: Buffer.from(JSON.stringify(data)).toString('base64') });
export function secureGateway({ identity, port, now = Date.now, forward = localRelayResponse }) {
  const peers = new Map(), seen = new Map();
  async function handle(frame) {
    if (frame.path === '/healthz' && frame.method === 'GET') return forward(frame, { port });
    if (frame.path !== '/_secure' || frame.method !== 'POST') return outer(frame, 426, { error: '암호화 연결이 필요합니다. 앱을 업데이트하세요.', code: 'SECURE_CHANNEL_REQUIRED' });
    try {
      if (frame.body.length > 100000) throw new Error('Request too large');
      for (const [key, expiry] of seen) if (expiry <= now()) seen.delete(key);
      for (const [key, peer] of peers) if (peer.touched < now() - 3600000) peers.delete(key);
      const packet = JSON.parse(frame.body); if (packet.v !== 1 || typeof packet.clientKey !== 'string' || packet.clientKey.length > 200) throw new Error('Invalid channel');
      let peer = peers.get(packet.clientKey);
      if (!peer) { if (peers.size >= 64) throw new Error('Too many channels'); peer = { keys: await channelKeys(identity, packet.clientKey, 'notebook'), cookies: new Map(), touched: now() }; }
      const request = await unseal(peer.keys.receive, packet);
      if (request.direction !== 'request' || typeof request.id !== 'string' || !/^[a-f0-9-]{36}$/.test(request.id) || !Number.isFinite(request.at) || Math.abs(now() - request.at) > 300000 || !['GET', 'POST', 'DELETE'].includes(request.method) || typeof request.path !== 'string' || !request.path.startsWith('/api/') || request.path === '/api/events' || /[\r\n\\]/.test(request.path) || typeof request.body !== 'string' || Buffer.byteLength(request.body) > 40000) throw new Error('Invalid request');
      const replay = packet.clientKey + ':' + packet.nonce;
      if (seen.has(replay) || seen.size >= 8192) throw new Error('Repeated or excessive request');
      seen.set(replay, now() + 600000); peer.touched = now();
      const conditional = request.headers && typeof request.headers['If-None-Match'] === 'string' ? { 'if-none-match': request.headers['If-None-Match'] } : {};
      const result = await forward({ type: 'request', id: request.id, path: request.path, method: request.method, body: request.body, headers: { ...conditional, 'content-type': 'application/json', 'x-pocket-channel': packet.clientKey, cookie: [...peer.cookies].map(([key, value]) => key + '=' + value).join('; ') } }, { port });
      for (const [key, value] of result.headers) if (key.toLowerCase() === 'set-cookie') { const pair = value.split(';')[0], at = pair.indexOf('='); peer.cookies.set(pair.slice(0, at), pair.slice(at + 1)); }
      if ([...peer.cookies.values()].some(Boolean)) peers.set(packet.clientKey, peer); else if (peers.get(packet.clientKey) === peer) peers.delete(packet.clientKey);
      const reply = { direction: 'response', id: request.id, at: now(), status: result.status, headers: result.headers.filter(([key]) => key.toLowerCase() !== 'set-cookie'), body: result.body };
      return outer(frame, 200, { v: 1, ...await seal(peer.keys.send, reply) });
    } catch { return outer(frame, 400, { error: '암호화 연결을 확인하지 못했습니다. 노트북 QR의 키와 기기 시간을 확인하세요.', code: 'SECURE_CHANNEL_FAILED' }); }
  }
  return { handle, clear: () => { peers.clear(); seen.clear(); }, publicKey: identity.publicKey };
}
