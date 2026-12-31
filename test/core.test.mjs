import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChoices } from '../src/screen.mjs';
import { SessionStore } from '../src/sessions.mjs';
const screen = 'Allow this command?\n❯ 1. Allow once\n  2. Deny\n';
test('only actionable menus become choices', () => { assert.equal(parseChoices(screen).length, 2); for (const text of ['1. Prose\n2. More prose', '> 1. One\n> 2. Two', '> 2. One\n  4. Two']) assert.deepEqual(parseChoices(text), []); });
test('session input rejects stale, duplicate, malformed choices and control characters', async () => {
  const calls = [], native = async req => { calls.push(req); return req.op === 'list' ? [{ pid: 42, identity: 't', agent: 'codex' }] : { text: screen }; };
  const store = new SessionStore({ native }), s = await store.attach({ pid: 42, identity: 't' });
  await assert.rejects(store.input(s.id, { type: 'choice', number: 2, revision: 'old' }), /STALE_SCREEN/);
  await assert.rejects(store.input(s.id, { type: 'choice', number: 99, revision: s.revision }), /선택지/);
  await assert.rejects(store.input(s.id, { type: 'message', text: '\x1b[A', revision: s.revision }), /메시지/);
  await store.input(s.id, { type: 'choice', number: 2, revision: s.revision });
  assert.equal(calls.find(c => c.op === 'choice').delta, 1);
  await assert.rejects(store.input(s.id, { type: 'choice', number: 2, revision: s.revision }), /이전 입력/);
  await store.detach(s.id); assert.equal(store.list().length, 0); assert.ok(!calls.some(c => c.op === 'kill'));
});
test('requests for one terminal are serialized', async () => {
  let active = 0, peak = 0;
  const native = async req => { if (req.op === 'list') return [{ pid: 42, identity: 't', agent: 'codex' }]; active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 10)); active--; return { text: screen }; };
  const store = new SessionStore({ native }), s = await store.attach({ pid: 42, identity: 't' });
  await Promise.all([store.refresh(s.id), store.input(s.id, { type: 'message', text: 'hello', revision: s.revision })]); assert.equal(peak, 1);
});
