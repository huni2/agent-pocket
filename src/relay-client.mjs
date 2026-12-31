const RESPONSE_HEADERS = new Set(['content-type', 'set-cookie', 'etag', 'cache-control', 'content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy']);
const REQUEST_HEADERS = new Set(['content-type', 'cookie', 'origin', 'if-none-match', 'x-pocket-channel']);
export async function localRelayResponse(frame, { port, fetchLocal = fetch } = {}) {
  if (frame?.type !== 'request' || typeof frame.id !== 'string' || !/^[a-f0-9-]{36}$/.test(frame.id) || !['GET', 'POST', 'DELETE', 'HEAD'].includes(frame.method) || typeof frame.path !== 'string' || !frame.path.startsWith('/') || /[\r\n\\]/.test(frame.path) || typeof frame.body !== 'string' || Buffer.byteLength(frame.body) > 40000) throw new Error('Invalid relay request');
  const url = new URL(`http://127.0.0.1:${port}${frame.path}`);
  if (url.hostname !== '127.0.0.1' || url.port !== String(port)) throw new Error('Invalid local origin');
  const headers = {}; for (const [key, value] of Object.entries(frame.headers || {})) if (REQUEST_HEADERS.has(key.toLowerCase()) && typeof value === 'string') headers[key] = value;
  const response = await fetchLocal(url, { method: frame.method, headers, body: ['GET', 'HEAD'].includes(frame.method) ? undefined : frame.body || undefined, redirect: 'error', signal: AbortSignal.timeout(15000) });
  const bytes = Buffer.from(await response.arrayBuffer()); if (bytes.length > 2000000) throw new Error('Local response too large');
  return { type: 'response', id: frame.id, status: response.status, headers: [...response.headers.entries()].filter(([key]) => RESPONSE_HEADERS.has(key.toLowerCase())), body: bytes.toString('base64') };
}
export function connectRelay({ origin, secret, port, handleRequest, onStatus = () => {}, onError = () => {} }) {
  const url = new URL('/_relay/connect', origin); url.protocol = 'wss:';
  let socket, timer, heartbeat, stopped = false, retries = 0, lastSeen = Date.now();
  function connect() {
    if (stopped) return; onStatus('connecting');
    socket = new WebSocket(url, ['pocket-v1', secret]); const current = socket;
    let finished = false;
    function disconnected() {
      if (finished) return; finished = true;
      clearTimeout(startupTimeout); clearInterval(heartbeat); onStatus('offline');
      if (!stopped) timer = setTimeout(connect, Math.min(20000, 1000 * 2 ** Math.min(retries++, 4)) + Math.random() * 500);
    }
    const startupTimeout = setTimeout(() => { if (current.readyState !== 1) { disconnected(); current.close(); } }, 15000);
    current.addEventListener('open', () => {
      if (finished || stopped) { current.close(); return; }
      clearTimeout(startupTimeout); retries = 0; lastSeen = Date.now(); onStatus('online');
      heartbeat = setInterval(() => { if (Date.now() - lastSeen > 75000) current.close(); else if (current.readyState === 1) current.send('pocket-ping'); }, 25000);
    });
    current.addEventListener('message', async event => {
      lastSeen = Date.now(); if (event.data === 'pocket-pong') return; let frame;
      try {
        if (typeof event.data !== 'string' || event.data.length > 160000) throw new Error('Invalid frame');
        frame = JSON.parse(event.data); const response = await (handleRequest ? handleRequest(frame) : localRelayResponse(frame, { port }));
        if (current.readyState === 1) current.send(JSON.stringify(response));
      } catch {
        if (frame?.id && current.readyState === 1) current.send(JSON.stringify({ type: 'response', id: frame.id, status: 502, headers: [['content-type', 'application/json; charset=utf-8']], body: Buffer.from(JSON.stringify({ error: '노트북 응답을 전달하지 못했습니다. 입력 결과를 확인한 뒤 다시 시도하세요.' })).toString('base64') }));
      }
    });
    current.addEventListener('error', event => { onError(event.error?.message || event.message || 'WebSocket connection failed'); disconnected(); current.close(); });
    current.addEventListener('close', disconnected);
  }
  connect();
  return { stop() { stopped = true; clearTimeout(timer); clearInterval(heartbeat); socket?.close(); } };
}
