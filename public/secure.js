import { newIdentity, channelKeys, seal, unseal } from './channel.js';
let identityPromise, keys;
let draftWrites=Promise.resolve();
async function database() { return new Promise((resolve, reject) => { const request = indexedDB.open('pocket-channel-v1', 1); request.onupgradeneeded = () => request.result.createObjectStore('identity'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error('기기 보안 저장소를 열지 못했어요. Chrome의 사이트 저장 권한을 확인하세요.')); }); }
async function draftRecord(key,value) { const db=await database(); return new Promise((resolve,reject)=>{const tx=db.transaction('identity',value===undefined?'readonly':'readwrite'),store=tx.objectStore('identity'),req=value===undefined?store.get(key):store.put(value,key);tx.oncomplete=()=>{db.close();resolve(value===undefined?req.result:value);};tx.onerror=tx.onabort=()=>{db.close();reject(new Error('암호화 초안을 저장하거나 읽지 못했습니다.'));};}); }
async function draftKey(){
  const existing=await draftRecord('draft-key');if(existing)return existing;
  const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const db=await database();return new Promise((resolve,reject)=>{let chosen;const tx=db.transaction('identity','readwrite'),store=tx.objectStore('identity'),req=store.get('draft-key');req.onsuccess=()=>{chosen=req.result||candidate;if(!req.result)store.put(chosen,'draft-key');};tx.oncomplete=()=>{db.close();resolve(chosen);};tx.onerror=tx.onabort=()=>{db.close();reject(new Error('초안 보안 키를 저장하지 못했습니다.'));};});
}
export function saveDraftState(state){
  const text=JSON.stringify(state);if(text.length>110000)throw new Error('초안 저장 용량을 초과했습니다.');
  draftWrites=draftWrites.catch(()=>{}).then(async()=>{const key=await draftKey(),nonce=crypto.getRandomValues(new Uint8Array(12));const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,additionalData:new TextEncoder().encode('pocket-drafts-v1')},key,new TextEncoder().encode(text));await draftRecord('drafts',{v:1,nonce,ciphertext});});return draftWrites;
}
export async function loadDraftState(){await draftWrites;const envelope=await draftRecord('drafts');if(!envelope)return null;const key=await draftRecord('draft-key');if(!key||envelope.v!==1||envelope.nonce?.length!==12||envelope.ciphertext?.byteLength>350100)throw new Error('저장된 초안을 확인하지 못했습니다.');const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:envelope.nonce,additionalData:new TextEncoder().encode('pocket-drafts-v1')},key,envelope.ciphertext);return JSON.parse(new TextDecoder().decode(plaintext));}
export function clearDraftState(){draftWrites=draftWrites.catch(()=>{}).then(()=>draftRecord('drafts',null));return draftWrites;}
async function readIdentity() { const db = await database(); return new Promise((resolve, reject) => { const tx = db.transaction('identity', 'readonly'), request = tx.objectStore('identity').get('main'); request.onsuccess = () => { db.close(); resolve(request.result); }; request.onerror = () => { db.close(); reject(new Error('기기 연결 키를 읽지 못했습니다.')); }; }); }
async function saveIdentity(value) { const db = await database(); return new Promise((resolve, reject) => { const tx = db.transaction('identity', 'readwrite'); tx.objectStore('identity').put(value, 'main'); tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(new Error('기기 연결 키를 저장하지 못했습니다.')); }; }); }
async function identity() { if (!identityPromise) identityPromise = (async () => { const existing = await readIdentity(); if (existing) return existing; const created = await newIdentity(); await saveIdentity(created); return created; })().catch(error => { identityPromise = null; throw error; }); return identityPromise; }
export async function hasNotebookTrust() { return Boolean((await identity()).serverKey); }
export async function pinNotebookKey(publicKey, relayOrigin = location.origin) {
  const device = await identity();
  const url = new URL(relayOrigin); if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('중계 주소를 확인하세요.');
  if (device.serverKey && device.serverKey !== publicKey) throw new Error('기존 노트북 암호화 키와 다릅니다. 자동으로 바꾸지 않았어요. 노트북 관리 화면에서 키 변경 여부를 확인하세요.');
  if (device.relayOrigin && device.relayOrigin !== url.origin) throw new Error('기존 중계 주소와 다릅니다. 자동으로 바꾸지 않았어요.');
  const next = await channelKeys(device, publicKey, 'phone'); device.serverKey = publicKey; device.relayOrigin = url.origin; await saveIdentity(device); keys = next;
}
export async function pocketFetch(path, options = {}) {
  const device = await identity();
  if (!device.serverKey) throw Object.assign(new Error('노트북의 새 QR로 암호화 연결을 먼저 설정해 주세요. 기존 기기 등록은 유지됩니다.'), { code: 'PAIR_KEY_REQUIRED', status: 428 });
  if (!keys) keys = await channelKeys(device, device.serverKey, 'phone');
  const id = crypto.randomUUID(), request = { direction: 'request', id, at: Date.now(), method: options.method || 'GET', path, body: options.body || '', headers: options.headers || {} };
  const packet = { v: 1, clientKey: device.publicKey, ...await seal(keys.send, request) };
  const response = await fetch((device.relayOrigin || location.origin) + '/_secure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', cache: 'no-store', body: JSON.stringify(packet), signal: options.signal || AbortSignal.timeout(22000) });
  const envelope = await response.json(); if (!response.ok) throw Object.assign(new Error(envelope.error || '암호화 연결에 실패했습니다.'), { status: response.status, code: envelope.code });
  const reply = await unseal(keys.receive, envelope);
  if (reply.direction !== 'response' || reply.id !== id || !Number.isFinite(reply.at) || Math.abs(Date.now() - reply.at) > 300000) throw new Error('암호화 응답을 확인하지 못했습니다.');
  const bytes = [204, 205, 304].includes(reply.status) ? null : Uint8Array.from(atob(reply.body), c => c.charCodeAt(0));
  return new Response(bytes, { status: reply.status, headers: reply.headers });
}
