import { newIdentity, channelKeys, seal, unseal } from '../public/channel.js';
export async function secureTestClient({ origin, notebookKey }) {
  const identity = await newIdentity(), keys = await channelKeys(identity, notebookKey, 'phone');
  return async (path, { method = 'GET', body } = {}) => {
    const id = crypto.randomUUID(), envelope = { v: 1, clientKey: identity.publicKey, ...await seal(keys.send, { direction: 'request', id, at: Date.now(), method, path, body: body ? JSON.stringify(body) : '' }) };
    const response = await fetch(origin + '/_secure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(envelope), signal: AbortSignal.timeout(25000) });
    const packet = await response.json(); if (!response.ok) throw new Error('Secure round-trip failed: ' + response.status);
    const reply = await unseal(keys.receive, packet); if (reply.id !== id || reply.direction !== 'response') throw new Error('Invalid encrypted response');
    return new Response([204, 205, 304].includes(reply.status) ? null : Buffer.from(reply.body, 'base64'), { status: reply.status, headers: reply.headers });
  };
}
