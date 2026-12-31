import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB, IDBFactory } from 'fake-indexeddb';
import { newIdentity, channelKeys, unseal } from '../public/channel.js';
import { secureGateway } from '../src/secure-gateway.mjs';
test('browser channel pins the notebook, stores non-exportable identity and resumes its key-bound session on reload', async t => {
  const oldDatabase = globalThis.indexedDB, oldFetch = globalThis.fetch; globalThis.indexedDB = indexedDB;
  t.after(() => { globalThis.indexedDB = oldDatabase; globalThis.fetch = oldFetch; });
  const notebook = await newIdentity(), observed = [];
  const gateway = secureGateway({ identity: notebook, port: 4317, forward: async frame => ({ type: 'response', id: frame.id, status: frame.path.endsWith('login') || frame.headers.cookie === 'pocket=PRIVATE_AUTH_COOKIE' ? 200 : 401, headers: [['content-type', 'application/json'], ...(frame.path.endsWith('login') ? [['set-cookie', 'pocket=PRIVATE_AUTH_COOKIE; HttpOnly']] : [])], body: Buffer.from(JSON.stringify({ text: 'PRIVATE_RESPONSE' })).toString('base64') }) });
  globalThis.fetch = async (path, options) => { assert.equal(path, 'https://relay.example.com/_secure'); observed.push(options.body); const result = await gateway.handle({ type: 'request', id: crypto.randomUUID(), path: '/_secure', method: 'POST', body: options.body }); return new Response(Buffer.from(result.body, 'base64'), { status: result.status, headers: result.headers }); };
  const first = await import('../public/secure.js?fixture=first'); assert.equal(await first.hasNotebookTrust(), false);
  await assert.rejects(first.pocketFetch('/api/state'), /QR/); await first.pinNotebookKey(notebook.publicKey, 'https://relay.example.com');
  assert.equal((await first.pocketFetch('/api/login', { method: 'POST', body: JSON.stringify({ secret: 'PRIVATE_INPUT' }) })).status, 200);
  const second = await import('../public/secure.js?fixture=second'); assert.equal(await second.hasNotebookTrust(), true);
  assert.equal((await second.pocketFetch('/api/state')).status, 200);
  const wrong = await newIdentity(); await assert.rejects(second.pinNotebookKey(wrong.publicKey, 'https://relay.example.com'), /기존 노트북/);
  const open = indexedDB.open('pocket-channel-v1', 1); const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = reject; });
  const identity = await new Promise(resolve => { const request = db.transaction('identity').objectStore('identity').get('main'); request.onsuccess = () => resolve(request.result); }); db.close();
  assert.equal(identity.privateKey.extractable, false); await assert.rejects(crypto.subtle.exportKey('pkcs8', identity.privateKey));
  assert.ok(observed.every(text => !text.includes('PRIVATE_INPUT') && !text.includes('PRIVATE_AUTH_COOKIE') && !text.includes('PRIVATE_RESPONSE')));
});

test('drafts are encrypted at rest, restore after reload, and corrupted drafts can be cleared without changing identity',async t=>{
  const original=globalThis.indexedDB;globalThis.indexedDB=new IDBFactory();t.after(()=>globalThis.indexedDB=original);
  const first=await import('../public/secure.js?fixture=drafts-first'),second=await import('../public/secure.js?fixture=drafts-second');
  await Promise.all([first.saveDraftState({drafts:[['a','first writer']]}),second.saveDraftState({drafts:[['b','second writer']]})]);
  assert.ok((await first.loadDraftState()).drafts.length);
  const state={drafts:Array.from({length:12},(_,i)=>['room-'+i,'한'.repeat(7950)+'PRIVATE_DRAFT_BODY']),selectedId:'room-0',chatOpen:true};
  await first.saveDraftState(state);assert.deepEqual(await second.loadDraftState(),state);
  const open=indexedDB===globalThis.indexedDB?indexedDB.open('pocket-channel-v1',1):globalThis.indexedDB.open('pocket-channel-v1',1);
  const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=reject;});
  const get=key=>new Promise(resolve=>{const request=db.transaction('identity').objectStore('identity').get(key);request.onsuccess=()=>resolve(request.result);});
  const key=await get('draft-key'),envelope=await get('drafts');assert.equal(key.extractable,false);await assert.rejects(crypto.subtle.exportKey('raw',key));
  assert.ok(!Buffer.from(envelope.ciphertext).includes(Buffer.from('PRIVATE_DRAFT_BODY')));
  const corrupt=new Uint8Array(envelope.ciphertext);corrupt[corrupt.length-1]^=1;
  await new Promise((resolve,reject)=>{const tx=db.transaction('identity','readwrite');tx.objectStore('identity').put({marker:'identity-preserved'},'main');tx.objectStore('identity').put({...envelope,ciphertext:corrupt.buffer},'drafts');tx.oncomplete=resolve;tx.onerror=reject;});
  await assert.rejects(second.loadDraftState());await second.clearDraftState();assert.equal(await second.loadDraftState(),null);assert.equal((await get('main')).marker,'identity-preserved');db.close();
});
