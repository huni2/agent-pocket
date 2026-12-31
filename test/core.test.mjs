import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChoices } from '../src/screen.mjs';
import { SessionStore } from '../src/sessions.mjs';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { join,resolve,relative,isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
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

test('same request executes once, survives restart and never persists the command in its receipt', async t => {
  const dir=mkdtempSync(join(tmpdir(),'pocket-receipt-')); t.after(()=>{const tail=relative(resolve(tmpdir()),resolve(dir));assert.ok(!tail.startsWith('..')&&!isAbsolute(tail)&&tail.startsWith('pocket-receipt-'));rmSync(dir,{recursive:true});});
  let writes=0;
  const native=async req=>{if(req.op==='write') writes++;return {text:screen};};
  const stateFile=join(dir,'sessions.json'), store=new SessionStore({stateFile,native,privacy:{saveHistory:false}});
  const room=await store.register({pid:42,identity:'fixture',agent:'codex'},'fixture','attached');
  const body={type:'message',text:'SECRET_COMMAND_BODY',revision:room.revision,requestId:'11111111-1111-4111-8111-111111111111'};
  await Promise.all([store.input(room.id,body),store.input(room.id,body)]); assert.equal(writes,1);
  assert.equal(store.receipt(room.id,body.requestId).status,'delivered');
  assert.equal(store.receipt(room.id,body.requestId).fingerprint,undefined);
  assert.ok(!readFileSync(stateFile,'utf8').includes('SECRET_COMMAND_BODY'));
  const restored=new SessionStore({stateFile,native});
  assert.equal((await restored.input(room.id,body)).receipt.status,'delivered'); assert.equal(writes,1);
  await assert.rejects(restored.input(room.id,{...body,text:'different'}),/다른 입력/);
});

test('partial native failures remain uncertain and require explicit acknowledgement of a fresh screen', async () => {
  let writes=0, current=screen;
  const store=new SessionStore({native:async req=>{if(req.op==='write'){writes++;throw new Error('Only part of the input was delivered');}return{text:current};}});
  const room=await store.register({pid:42,identity:'fixture',agent:'codex'},'fixture','attached');
  const body={type:'message',text:'command',revision:room.revision,requestId:'22222222-2222-4222-8222-222222222222'};
  await assert.rejects(store.input(room.id,body),error=>error.code==='INPUT_UNCERTAIN');
  await assert.rejects(store.input(room.id,body),error=>error.code==='INPUT_UNCERTAIN'); assert.equal(writes,1);
  assert.equal(store.receipt(room.id,body.requestId).status,'unknown');
  await assert.rejects(store.acknowledgeReceipt(room.id,{requestId:body.requestId,confirmed:false,revision:room.revision}));
  current='new screen'; await assert.rejects(store.acknowledgeReceipt(room.id,{requestId:body.requestId,confirmed:true,revision:room.revision}),/STALE_SCREEN/);
  await store.refresh(room.id); await store.acknowledgeReceipt(room.id,{requestId:body.requestId,confirmed:true,revision:store.get(room.id).revision});
  assert.equal(store.get(room.id).inputPending,false); assert.equal(writes,1);
  await assert.rejects(store.input(room.id,body),error=>error.code==='INPUT_UNCERTAIN');
});

test('revoking permission rejects commands still waiting in the terminal queue', async () => {
  let allowed=true,writes=0,release,started;
  const start=new Promise(resolve=>started=resolve),finish=new Promise(resolve=>release=resolve);
  const store=new SessionStore({native:async req=>{if(req.op==='write'){writes++;started();await finish;}return{text:screen};}});
  const room=await store.register({pid:42,identity:'fixture',agent:'codex'},'fixture','attached');
  const options={authorize:()=>{if(!allowed) throw Object.assign(new Error('permission revoked'),{status:403});}};
  const first=store.input(room.id,{type:'message',text:'first',revision:room.revision},options); await start;
  const second=store.input(room.id,{type:'message',text:'second',revision:room.revision},options);
  const refused=assert.rejects(second,/permission revoked/); allowed=false;release();await first;await refused;assert.equal(writes,1);
});
