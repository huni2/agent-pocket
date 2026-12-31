import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localRelayResponse } from '../src/relay-client.mjs';
const frame = () => ({ type: 'request', id: randomUUID(), method: 'POST', path: '/api/pair', headers: { 'content-type': 'application/json', cookie: 'pocket=example', 'x-untrusted': 'discard' }, body: '{"code":"한글"}' });

test('relay preserves Unicode and required cookies while fixing the target to localhost', async () => {
  let seen;
  const result = await localRelayResponse(frame(), { port: 4317, fetchLocal: async (url, options) => {
    seen = { url: url.toString(), ...options };
    return new Response('한글 결과', { headers: { 'content-type': 'text/plain; charset=utf-8', 'set-cookie': 'pocket=test; HttpOnly; Secure', 'x-untrusted': 'discard' } });
  } });
  assert.equal(seen.url, 'http://127.0.0.1:4317/api/pair');
  assert.equal(seen.headers.cookie, 'pocket=example'); assert.equal(seen.headers['x-untrusted'], undefined);
  assert.equal(seen.redirect, 'error'); assert.equal(seen.body, '{"code":"한글"}');
  assert.equal(Buffer.from(result.body, 'base64').toString('utf8'), '한글 결과');
  assert.ok(result.headers.some(([key, value]) => key === 'set-cookie' && value.includes('Secure')));
  assert.ok(!result.headers.some(([key]) => key === 'x-untrusted'));
});
test('relay rejects absolute URLs, injected paths, unsupported methods, and oversized input before fetching', async () => {
  const fetchLocal = async () => assert.fail('Invalid frame must never be fetched');
  for (const patch of [{ path: 'https://example.com/' }, { path: '/\\example.com/' }, { path: '/api/state\r\nHost: example.com' }, { method: 'CONNECT' }, { body: 'a'.repeat(40001) }, { id: 'not-a-request-id' }]) {
    await assert.rejects(localRelayResponse({ ...frame(), ...patch }, { port: 4317, fetchLocal }), /Invalid relay request/);
  }
});
test('relay carries a conditional 304 response without inventing a response body', async () => {
  const result = await localRelayResponse({ ...frame(), method: 'GET', path: '/api/state', body: '' }, { port: 4317, fetchLocal: async () => new Response(null, { status: 304, headers: { ETag: '"same"' } }) });
  assert.equal(result.status, 304); assert.equal(result.body, '');
});
