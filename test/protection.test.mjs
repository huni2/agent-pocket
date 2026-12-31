import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { ProtectedStore } from '../src/protected-store.mjs';
import { SessionStore } from '../src/sessions.mjs';
import { newIdentity, channelKeys, seal, unseal } from '../public/channel.js';
import { secureGateway } from '../src/secure-gateway.mjs';
test('protected storage migrates plaintext atomically, rejects changed ciphertext, and supports disabling and clearing history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pocket-protection-'));
  try {
    const file = join(dir, 'legacy.json'), store = new ProtectedStore(randomBytes(32));
    writeFileSync(file, JSON.stringify({ transcript: 'PRIVATE_TRANSCRIPT' })); assert.equal(store.read(file).transcript, 'PRIVATE_TRANSCRIPT');
    assert.ok(!readFileSync(file, 'utf8').includes('PRIVATE_TRANSCRIPT'));
    const envelope = JSON.parse(readFileSync(file, 'utf8')); envelope.tag = Buffer.alloc(16).toString('base64'); writeFileSync(file, JSON.stringify(envelope)); assert.throws(() => store.read(file));
    const stateFile = join(dir, 'sessions.json'), privacy = { saveHistory: false };
    const sessions = new SessionStore({ stateFile, storage: store, privacy, native: async () => ({ text: 'PRIVATE_SCREEN' }) });
    const session = await sessions.register({ pid: 42, identity: 'fixture', agent: 'codex' }, 'test', 'attached');
    assert.equal(session.screen, 'PRIVATE_SCREEN'); assert.equal(store.read(stateFile).sessions[0].screen, '');
    privacy.saveHistory = true; sessions.save(); assert.equal(store.read(stateFile).sessions[0].screen, 'PRIVATE_SCREEN');
    sessions.clearHistory(); assert.equal(store.read(stateFile).sessions[0].screen, ''); assert.equal(sessions.get(session.id).pid, 42);
  } finally { rmSync(dir, { recursive: true }); }
});
test('encrypted gateway hides payload and auth cookies, rejects replay/plaintext/tampering, and binds auth to the client key', async () => {
  const notebook = await newIdentity(), phone = await newIdentity(), keys = await channelKeys(phone, notebook.publicKey, 'phone');
  const gateway = secureGateway({ identity: notebook, port: 4317, forward: async frame => ({ type: 'response', id: frame.id, status: frame.path.endsWith('login') || frame.headers.cookie === 'pocket=AUTH_ONLY_ON_NOTEBOOK' ? 200 : 401, headers: [['content-type', 'application/json'], ...(frame.path.endsWith('login') ? [['set-cookie', 'pocket=AUTH_ONLY_ON_NOTEBOOK; HttpOnly; Secure']] : [])], body: Buffer.from(JSON.stringify({ result: 'PRIVATE_TERMINAL_REPLY' })).toString('base64') }) });
  const create = async (identity, channel, path) => ({ type: 'request', id: crypto.randomUUID(), method: 'POST', path: '/_secure', headers: {}, body: JSON.stringify({ v: 1, clientKey: identity.publicKey, ...await seal(channel.send, { direction: 'request', id: crypto.randomUUID(), at: Date.now(), method: 'POST', path, body: JSON.stringify({ text: 'PRIVATE_MESSAGE' }) }) }) });
  const frame = await create(phone, keys, '/api/login'); assert.ok(!frame.body.includes('PRIVATE_MESSAGE'));
  const response = await gateway.handle(frame); assert.equal(response.status, 200);
  assert.ok(!JSON.stringify(response).includes('PRIVATE_TERMINAL_REPLY')); assert.ok(!JSON.stringify(response).includes('AUTH_ONLY_ON_NOTEBOOK'));
  const reply = await unseal(keys.receive, JSON.parse(Buffer.from(response.body, 'base64'))); assert.equal(reply.status, 200); assert.ok(!JSON.stringify(reply.headers).includes('set-cookie'));
  assert.equal((await gateway.handle(frame)).status, 400);
  const next = await gateway.handle(await create(phone, keys, '/api/state')); assert.equal((await unseal(keys.receive, JSON.parse(Buffer.from(next.body, 'base64')))).status, 200);
  const other = await newIdentity(), otherKeys = await channelKeys(other, notebook.publicKey, 'phone'); const unauthorized = await gateway.handle(await create(other, otherKeys, '/api/state')); assert.equal((await unseal(otherKeys.receive, JSON.parse(Buffer.from(unauthorized.body, 'base64')))).status, 401);
  const corrupted = await create(phone, keys, '/api/state'), packet = JSON.parse(corrupted.body); packet.ciphertext = 'A'.repeat(packet.ciphertext.length); corrupted.body = JSON.stringify(packet); assert.equal((await gateway.handle(corrupted)).status, 400);
  assert.equal((await gateway.handle({ ...frame, path: '/api/state' })).status, 426);
});
