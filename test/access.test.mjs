import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccessControl } from '../src/access.mjs';
import { createPocketServer, reservePocketPort } from '../src/server.mjs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createDesktop } from '../src/desktop.mjs';
import { SessionStore } from '../src/sessions.mjs';
import { verificationCredentials } from '../src/verification-provider.mjs';
import http from 'node:http';
const origin = 'https://phone.example.com';
test('startup owns the port before initialization and reuses the same listener for the protected app',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'pocket-startup-')),bootstrap=await reservePocketPort(0);let app;
  t.after(async()=>{if(app)await app.close();else if(bootstrap.listening)await new Promise(resolve=>bootstrap.close(resolve));rmSync(dir,{recursive:true});});
  const port=bootstrap.address().port;assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status,503);
  await assert.rejects(reservePocketPort(port),error=>error.code==='EADDRINUSE');
  app=createPocketServer({stateDir:dir,httpServer:bootstrap});assert.equal(app.server,bootstrap);assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`).then(r=>r.json())).ok,true);
});

test('duplicate connector startup exits without overwriting existing process metadata',async t=>{
  const bootstrap=await reservePocketPort(0);t.after(()=>new Promise(resolve=>bootstrap.close(resolve)));
  const directory=fileURLToPath(new URL('../',import.meta.url)),metadata=join(directory,'.local/remote-info.json');
  let before;try{before=readFileSync(metadata);}catch{}
  const outcome=await new Promise(resolve=>execFile(process.execPath,['src/connector.mjs'],{cwd:directory,env:{...process.env,POCKET_PORT:String(bootstrap.address().port),POCKET_NO_OPEN:'1'},windowsHide:true,timeout:8000},(error,stdout,stderr)=>resolve({error,stdout,stderr})));
  assert.equal(outcome.error?.code,1);if(before)assert.ok(readFileSync(metadata).equals(before));
});
async function enroll(access, id = 'credential-fixture') { const claim = await access.claim(access.issueTicket().ticket, '테스트 폰'); await access.finishRegistration(claim.pendingToken, { id, fixture: true, challenge: claim.options.challenge }); return claim; }

test('QR is one-use, expires, and cannot grant access before PC approval', async () => {
  let clock = 100000; const access = new AccessControl({ origin, now: () => clock, credentials: verificationCredentials() });
  const first = access.issueTicket(); clock += 120001; await assert.rejects(access.claim(first.ticket, 'phone'), /만료/);
  const ticket = access.issueTicket(); const outcomes = await Promise.allSettled([access.claim(ticket.ticket, 'one'), access.claim(ticket.ticket, 'two')]); assert.equal(outcomes.filter(x => x.status === 'fulfilled').length, 1);
  const claim = outcomes.find(x => x.status === 'fulfilled').value;
  assert.equal(access.pendingStatus(claim.pendingToken).status, 'credential'); assert.equal(access.pendingStatus(claim.pendingToken).sessionToken, undefined);
  assert.throws(() => access.decide(claim.id, true), /승인/);
  await access.finishRegistration(claim.pendingToken, { id: 'cred', fixture: true, challenge: claim.options.challenge });
  assert.equal(access.pendingStatus(claim.pendingToken).status, 'pending');
  access.decide(claim.id, true, { role: 'viewer', sessionIds: ['one'] });
  const token = access.pendingStatus(claim.pendingToken).sessionToken, device = access.device(token);
  access.allow(device, 'one'); assert.throws(() => access.allow(device, 'one', true), /허용/); assert.throws(() => access.allow(device, 'other'), /허용/);
  clock += 3600001; assert.equal(access.device(token), undefined);
});
test('approved passkey can reconnect without another PC approval; challenge replay and revoke are rejected', async () => {
  const access = new AccessControl({ origin, credentials: verificationCredentials() }), claim = await enroll(access);
  access.decide(claim.id, true, { role: 'controller', sessionIds: ['one'] });
  const options = await access.loginOptions(), response = { id: 'credential-fixture', fixture: true, challenge: options.options.challenge };
  const token = await access.login(options.id, response); assert.ok(access.device(token)); await assert.rejects(access.login(options.id, response), /만료/);
  access.revoke(access.device(token).id); assert.equal(access.device(token), undefined);
  const retry = await access.loginOptions(); await assert.rejects(access.login(retry.id, { ...response, challenge: retry.options.challenge }), /승인되지/);
});
test('legacy tokens are discarded and stored credentials contain no bearer tokens; project grants are exact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pocket-access-'));
  try {
    const file = join(dir, 'auth.json'); writeFileSync(file, JSON.stringify({ code: 'old-code', devices: [{ token: 'old-session' }] }));
    const access = new AccessControl({ file, origin, credentials: verificationCredentials() }); assert.equal(access.device('old-session'), undefined);
    const claim = await enroll(access); access.decide(claim.id, true, { role: 'controller', sessionIds: ['one'], projects: [dir], canLaunch: true });
    const token = access.pendingStatus(claim.pendingToken).sessionToken, device = access.device(token); access.allowLaunch(device, dir);
    const child = join(dir, 'child'); mkdirSync(child); assert.throws(() => access.allowLaunch(device, child), /허용/);
    const saved = readFileSync(file, 'utf8'); assert.ok(!saved.includes(token)); assert.ok(!saved.includes('old-code')); assert.ok(!saved.includes('old-session'));
    access.setEnabled(false); assert.equal(access.device(token), undefined); assert.throws(() => access.issueTicket(), /차단/);
  } finally { rmSync(dir, { recursive: true }); }
});
test('production WebAuthn refuses malformed registration evidence', async () => {
  const access = new AccessControl({ origin }); const claim = await access.claim(access.issueTicket().ticket, 'phone');
  await assert.rejects(access.finishRegistration(claim.pendingToken, { id: 'malformed' })); assert.throws(() => access.decide(claim.id, true));
});
test('synced passkey on a different device key requires fresh local approval and revokes previous sessions', async () => {
  const access = new AccessControl({ origin, credentials: verificationCredentials() });
  const claim = await access.claim(access.issueTicket().ticket, 'owner phone', 'phone-key-one');
  await access.finishRegistration(claim.pendingToken, { id: 'synced-passkey', fixture: true, challenge: claim.options.challenge }); access.decide(claim.id, true, { role: 'controller', sessionIds: ['room'] });
  const oldToken = access.pendingStatus(claim.pendingToken).sessionToken;
  const options = await access.loginOptions('phone-key-two'); const result = await access.login(options.id, { id: 'synced-passkey', fixture: true, challenge: options.options.challenge }, 'phone-key-two');
  assert.equal(result.needsApproval, true); assert.equal(access.pendingStatus(result.pendingToken).status, 'pending'); assert.equal(access.device(result.pendingToken), undefined); assert.ok(access.device(oldToken));
  assert.equal(access.publicState().pending[0].relink, true);
  access.decide(result.id, true); assert.equal(access.device(oldToken), undefined);
  const newToken = access.pendingStatus(result.pendingToken).sessionToken; assert.equal(access.device(newToken).channelId, 'phone-key-two'); assert.equal(access.device(newToken).role, 'controller');
  const reconnect = await access.loginOptions('phone-key-two'); const resumed = await access.login(reconnect.id, { id: 'synced-passkey', fixture: true, challenge: reconnect.options.challenge }, 'phone-key-two'); assert.equal(typeof resumed, 'string'); assert.ok(access.device(resumed));
});
test('HTTP enforces local-only approval, scoped viewer/controller permissions, secure cookies, and revocation', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pocket-api-')); const calls = [];
  const store = new SessionStore({ native: async req => { calls.push(req); return { text: '> 1. Yes\n  2. No' }; } });
  const room = await store.register({ pid: 42, identity: 't', agent: 'codex' }, 'allowed', 'attached');
  const app = createPocketServer({ stateDir: dir, store, publicOrigin: origin, credentialProvider: verificationCredentials(), transport: 'poll', pollMs: 60000 });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${app.server.address().port}`;
  const desktop = await createDesktop({ app, origin, port: 0 }), admin = new URL(desktop.url), adminBase = admin.origin;
  t.after(async () => { await desktop.close(); await app.close(); rmSync(dir, { recursive: true }); });
  async function request(path, { method = 'GET', body, cookie, adminRequest = false, requestOrigin } = {}) { return fetch((adminRequest ? adminBase : base) + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(requestOrigin ? { Origin: requestOrigin } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
  assert.equal((await request('/api/state')).status, 401); assert.equal((await request('/api/status', { adminRequest: true })).status, 401);
  assert.equal((await request('/api/auth/options', { method: 'POST', body: {}, requestOrigin: 'https://evil.example' })).status, 403);
  const hostileHostStatus = await new Promise((resolve, reject) => { const req = http.get(base + '/healthz', { headers: { Host: 'evil.example' } }, response => { response.resume(); resolve(response.statusCode); }); req.on('error', reject); });
  assert.equal(hostileHostStatus, 403);
  assert.equal((await request('/api/auth', { adminRequest: true, method: 'POST', body: { cap: 'wrong' }, requestOrigin: 'https://evil.example' })).status, 403);
  const adminLogin = await request('/api/auth', { adminRequest: true, method: 'POST', body: { cap: new URLSearchParams(admin.hash.slice(1)).get('admin') }, requestOrigin: adminBase });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';')[0];
  const ticketResponse = await request('/api/qr', { adminRequest: true, method: 'POST', cookie: adminCookie, body: {} }); assert.equal(ticketResponse.status, 200);
  const claim = await app.access.claim(app.access.issueTicket().ticket, 'phone');
  await app.access.finishRegistration(claim.pendingToken, { id: 'api-credential', fixture: true, challenge: claim.options.challenge });
  const pendingCookie = 'pocket_pending=' + claim.pendingToken;
  assert.equal((await request('/api/state', { cookie: pendingCookie })).status, 401);
  const approve = await request('/api/decide', { adminRequest: true, cookie: adminCookie, requestOrigin: adminBase, method: 'POST', body: { id: claim.id, approve: true, policy: { role: 'viewer', sessionIds: [room.id] } } }); assert.equal(approve.status, 200);
  const status = await request('/api/pair/status', { cookie: pendingCookie }); assert.match(status.headers.get('set-cookie'), /HttpOnly.*Secure/); const phoneCookie = status.headers.get('set-cookie').split(';')[0]; assert.equal((await status.json()).sessionToken, undefined);
  const view = await request('/api/state', { cookie: phoneCookie }); const etag = view.headers.get('etag'); assert.equal((await view.json()).sessions.length, 1);
  const unchanged = await fetch(base + '/api/state', { headers: { Cookie: phoneCookie, 'If-None-Match': etag } }); assert.equal(unchanged.status, 304);
  const deniedInput = await request(`/api/sessions/${room.id}/input`, { cookie: phoneCookie, method: 'POST', body: { type: 'key', key: 'enter', revision: room.revision } });
  assert.equal(deniedInput.status, 403); const failure = await deniedInput.json(); assert.equal(failure.code, 'INPUT_PERMISSION'); assert.ok(failure.reference);
  assert.equal((await request(`/api/sessions/${room.id}/receipt?id=11111111-1111-4111-8111-111111111111`,{cookie:phoneCookie})).status,403);
  assert.equal((await request(`/api/sessions/${room.id}/receipt`,{cookie:phoneCookie,method:'POST',body:{requestId:'11111111-1111-4111-8111-111111111111',confirmed:true,revision:room.revision}})).status,403);
  assert.equal(app.inputErrors.items.at(-1).sessionId, room.id);
  assert.ok(!JSON.stringify(app.inputErrors.items).includes('revision'));
  assert.equal((await request('/api/processes', { cookie: phoneCookie })).status, 403); assert.equal((await request('/api/status', { adminRequest: true, cookie: phoneCookie })).status, 401);
  const device = app.access.device(phoneCookie.slice(7));
  const originalRevision = device.policyRevision;
  const changedPolicy = await request('/api/policy', { adminRequest: true, cookie: adminCookie, requestOrigin: adminBase, method: 'POST', body: { id: device.id, policy: { role: 'controller', sessionIds: [room.id] } } });
  assert.equal(changedPolicy.status, 200);
  const changedView = await fetch(base + '/api/state', { headers: { Cookie: phoneCookie, 'If-None-Match': etag } });
  assert.equal(changedView.status, 200);
  const changedPermissions = (await changedView.json()).permissions;
  assert.equal(changedPermissions.role, 'controller'); assert.notEqual(changedPermissions.revision, originalRevision);
  assert.equal((await request('/api/permissions/ack', { cookie: phoneCookie, method: 'POST', body: { revision: originalRevision } })).status, 409);
  assert.equal((await request('/api/permissions/ack', { cookie: phoneCookie, method: 'POST', body: { revision: changedPermissions.revision } })).status, 200);
  const ownerView = await (await request('/api/status', { adminRequest: true, cookie: adminCookie })).json();
  assert.equal(ownerView.devices[0].policyAppliedRevision, changedPermissions.revision);
  assert.ok(ownerView.devices[0].policyAppliedAt);
  assert.equal((await request(`/api/sessions/${room.id}/input`, { cookie: phoneCookie, method: 'POST', body: { type: 'key', key: 'enter', revision: room.revision } })).status, 200);
  app.access.revoke(device.id); assert.equal((await request('/api/state', { cookie: phoneCookie })).status, 401);
});
