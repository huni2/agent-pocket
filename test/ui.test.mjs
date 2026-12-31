import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { takePairingTicket } from '../public/pairing.js';
import { desktopPage } from '../src/desktop-page.mjs';
const assetRoot = process.env.POCKET_UI_BUILD === 'menu' ? '../.local/menu-release/public/' : '../public/';
const html = readFileSync(new URL(assetRoot + 'index.html', import.meta.url), 'utf8');
const script = readFileSync(new URL(assetRoot + 'app.js', import.meta.url), 'utf8').replace(/^import[^\n]+\n/gm, '');
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
function phone(t, { installed = true, hash = '', state, pending, unauthorized = false, resume, pendingInputs, storedDraftState, draftReadError=false } = {}) {
  const dom = new JSDOM(html, { url: 'https://phone.example.com/' + hash, runScripts: 'outside-only', pretendToBeVisual: true }); t.after(() => dom.window.close());
  const { window } = dom; const calls = [];
  if (resume) window.sessionStorage.setItem('pocket-update-state', JSON.stringify(resume));
  if (pendingInputs) window.localStorage.setItem('pocket-pending-inputs',pendingInputs);
  window.matchMedia = () => ({ matches: installed }); window.takePairingTicket = takePairingTicket; window.AbortSignal = AbortSignal;
  window.pocketFetch = (...args) => window.fetch(...args); window.hasNotebookTrust = async () => true; window.pinNotebookKey = async () => {};
  const savedDrafts=[];window.saveDraftState=async value=>{savedDrafts.push(JSON.parse(JSON.stringify(value)));};window.loadDraftState=async()=>{if(draftReadError)throw new Error('corrupt draft');return storedDraftState||null;};window.clearDraftState=async()=>{};
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const base = { sessions: [], machine: 'test-notebook', transport: 'poll', permissions: { role: 'controller', canLaunch: true, allowSubfolders: true, projects: ['E:\\projects'], revision: 'one' } };
  window.fetch = async (path, options = {}) => { const body = options.body ? JSON.parse(options.body) : {}; calls.push({ path, body });
    if (path === '/api/state') return unauthorized ? Response.json({}, { status: 401 }) : Response.json(state || base);
    if (path === '/api/pair/status') return pending ? Response.json(pending) : Response.json({}, { status: 401 });
    if (path === '/api/projects/list' || path === '/api/projects/create') return Response.json({ cwd: body.path || body.parent + '\\' + body.name, name: body.name || 'projects', canCreate: true, parent: null, directories: [] });
    return Response.json({ ok: true });
  };
  window.eval(script); return { window, calls, savedDrafts, $: id => window.document.getElementById(id) };
}
test('browser only shows installation; installed app can browse, create folder and report changed permissions', async t => {
  const browser = phone(t, { installed: false }); await tick(); assert.equal(browser.$('install-screen').hidden, false); assert.equal(browser.calls.length, 0);
  const app = phone(t); await tick(); assert.equal(app.$('app').hidden, false); assert.match(app.$('permission-status').textContent, /제어 가능/);
  app.$('add-room').click(); await tick(); assert.equal(app.$('connect-dialog').open, true); assert.equal(app.$('folder-name').textContent, 'projects');
  app.$('folder-create-toggle').click(); app.$('folder-new-name').value = 'new-project'; app.$('folder-create-confirm').click(); await tick();
  assert.equal(app.$('project-path').value, 'E:\\projects\\new-project'); assert.match(app.$('toast').textContent, /새 폴더/);
  app.window.acceptState({ sessions: [], machine: 'test-notebook', transport: 'poll', permissions: { role: 'viewer', canLaunch: false, projects: [], revision: 'two' } });
  assert.match(app.$('toast').textContent, /권한이 적용/); assert.match(app.$('permission-status').textContent, /보기 전용/); assert.equal(app.$('launch-unavailable').hidden, false);
});
test('app update waits for encrypted drafts and never stores their plaintext in session storage', async t => {
  const room={id:'aaa',name:'Codex',agent:'codex',pid:42,online:true,revision:'rev',messages:[],choices:[],createdAt:new Date().toISOString()};
  const state={sessions:[room],machine:'test',transport:'poll',permissions:{role:'controller',canLaunch:false,projects:[]}};
  const app = phone(t, {state, storedDraftState:{drafts:[['aaa','아직 보내지 않은 메시지']],selectedId:'aaa',chatOpen:true}}); await tick();
  assert.equal(app.$('message').value, '아직 보내지 않은 메시지'); assert.equal(app.window.sessionStorage.getItem('pocket-update-state'), null);
  assert.equal(await app.window.pocketBeforeUpdate(), true);
  assert.equal(app.window.sessionStorage.getItem('pocket-update-state'),null);
  assert.equal(app.savedDrafts.at(-1).drafts[0][1],'아직 보내지 않은 메시지');
});
test('installed app resumes interrupted enrollment from its pending cookie without a fresh QR', async t => {
  const app = phone(t, { unauthorized: true, pending: { status: 'credential', code: '123456', options: { challenge: 'fixture' } } });
  await tick(); assert.equal(app.$('pair-form').hidden, false); assert.match(app.$('register-device').textContent, /패스키/); assert.equal(app.$('passkey-login').hidden, false);
});
test('accepted terminal input stays successful if state refresh fails; actual input errors remain visible with reference', async t => {
  const app = phone(t); await tick();
  const state = { sessions: [{ id: 'abc', name: 'existing', agent: 'codex', pid: 42, online: true, revision: 'rev', messages: [], choices: [], createdAt: new Date().toISOString() }], machine: 'test', transport: 'poll', permissions: { role: 'controller', canLaunch: false, projects: [] } };
  app.window.acceptState(state); app.window.document.querySelector('#rooms button').click();
  app.window.fetch = async path => path.endsWith('/input') ? Response.json({ ok: true }) : Response.json({ error: 'offline' }, { status: 503 });
  assert.equal(await app.window.sendInput({ type: 'message', text: 'hello' }), true);
  assert.match(app.$('send-status').textContent, /입력은 전달/); assert.equal(app.$('send-error').hidden, true);
  app.window.fetch = async path => path.endsWith('/input') ? Response.json({ error: 'screen changed', code: 'SCREEN_CHANGED', reference: 'reference1' }, { status: 409 }) : Response.json(state);
  assert.equal(await app.window.sendInput({ type: 'message', text: 'hello' }), false);
  assert.equal(app.$('send-error').hidden, false); assert.match(app.$('send-error').textContent, /SCREEN_CHANGED · reference1/);
});
test('phone shows all numbered choices, descriptions and Other; raw fallback stays open across updates', async t => {
  const app = phone(t); await tick();
  const session = { id: 'question', name: 'existing', agent: 'codex', pid: 42, online: true, revision: 'question-v1', screen: '> 1. First\n  2. Second\n  3. Other', messages: [], createdAt: new Date().toISOString(), choices: [
    { number: 1, label: 'First', selected: true, description: 'First option details' },
    { number: 2, label: 'Second', selected: false },
    { number: 3, label: 'Other', selected: false, kind: 'other' },
  ] };
  const state = { sessions: [session], machine: 'test', transport: 'poll', permissions: { role: 'controller', canLaunch: false, projects: [] } };
  app.window.acceptState(state); app.window.document.querySelector('#rooms button').click();
  const buttons = app.$('choices').querySelectorAll('button');
  assert.equal(buttons.length, 3);
  assert.match(buttons[0].textContent, /First option details/);
  assert.match(buttons[2].textContent, /Other.*직접 입력/);
  app.window.fetch = async (path, options = {}) => { app.calls.push({ path, body: options.body ? JSON.parse(options.body) : {} }); return Response.json(path === '/api/state' ? state : { ok: true }); };
  buttons[2].click(); await tick();
  const inputs = app.calls.filter(c => c.path.endsWith('/input'));
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].body.number, 3);
  assert.equal(inputs[0].body.revision, 'question-v1');
  assert.equal(inputs[0].body.text, undefined, 'Do not invent or automatically submit a free-text answer');
  assert.match(app.$('send-status').textContent, /직접 입력 옵션.*입력 칸/);
  app.$('keys-toggle').click();
  assert.equal(app.$('terminal-keys').hidden, false);
  assert.equal(app.window.document.querySelector('.raw-screen').open, true);
  app.window.acceptState({ ...state, sessions: [{ ...session, revision: 'question-v2', screen: 'Type your answer:', choices: [] }] });
  assert.equal(app.window.document.querySelector('.raw-screen').open, true);
  app.window.acceptState({ ...state, permissions: { ...state.permissions, role: 'viewer' } });
  assert.ok([...app.$('choices').querySelectorAll('button')].every(b => b.disabled));
});

test('desktop keeps a clear save result and marks a phone acknowledgement without rebuilding its settings', async t => {
  const dom = new JSDOM(desktopPage('fixture'), { url: 'http://127.0.0.1:4319/', runScripts: 'outside-only' }); t.after(() => dom.window.close());
  const { window } = dom; let applied = false;
  window.AbortSignal = AbortSignal;
  window.fetch = async path => Response.json(path === '/api/status' ? { enabled: true, connection: 'online', sessions: [], pending: [], devices: [{ id: 'phone', label: 'My phone', role: 'controller', sessionIds: [], projects: [], canLaunch: false, policyRevision: 'one', ...(applied ? { policyAppliedRevision: 'one', policyAppliedAt: Date.now() } : {}) }] } : path === '/api/qr' ? { image: 'data:image/png;base64,', expiresAt: Date.now() + 120000 } : { ok: true });
  window.eval(window.document.querySelector('script').textContent); await tick();
  const save = [...window.document.querySelectorAll('button')].find(b => b.textContent === '권한 저장'); save.click(); await tick(); assert.match(window.document.querySelector('#error').textContent, /권한을 저장했습니다/);
  applied = true; await new Promise(resolve => setTimeout(resolve, 2050));
  assert.match(window.document.querySelector('[data-device-status]').textContent, /적용 완료/);
});

test('real phone app isolates terminal drafts and does not erase another room after an in-flight send', async t => {
  const app = phone(t); await tick();
  const room = id => ({ id, name:id, agent:'codex', pid:42, online:true, revision:id+'-v1', messages:[], choices:[], createdAt:new Date().toISOString() });
  const state = { sessions:[room('aaa'),room('bbb')], machine:'test', transport:'poll', permissions:{role:'controller',canLaunch:false,projects:[]} };
  app.window.acceptState(state);
  app.$('rooms').children[0].click(); app.$('message').value='A draft'; app.$('message').dispatchEvent(new app.window.Event('input'));
  app.$('rooms').children[1].click(); assert.equal(app.$('message').value,'');
  app.$('message').value='B draft'; app.$('message').dispatchEvent(new app.window.Event('input'));
  app.$('rooms').children[0].click(); assert.equal(app.$('message').value,'A draft');
  let release; const accepted=new Promise(resolve=>release=resolve);
  app.window.fetch=async path=>path.endsWith('/input') ? accepted : Response.json(state);
  app.$('message-form').dispatchEvent(new app.window.Event('submit',{cancelable:true}));
  app.$('rooms').children[1].click(); assert.equal(app.$('message').value,'B draft');
  release(Response.json({ok:true})); await tick();
  assert.equal(app.$('message').value,'B draft');
  app.$('rooms').children[0].click(); assert.equal(app.$('message').value,'');
});

test('lost POST response is reconciled by receipt without a second terminal input',async t=>{
  const app=phone(t);await tick();
  const state={sessions:[{id:'aaa',name:'Codex',agent:'codex',pid:42,online:true,revision:'rev',screen:'ready',messages:[],choices:[],createdAt:new Date().toISOString()}],machine:'test',transport:'poll',permissions:{role:'controller',canLaunch:false,projects:[]}};
  app.window.acceptState(state);app.$('rooms').children[0].click();let writes=0,receivedId;
  app.window.fetch=async(path,options={})=>{if(path.endsWith('/input')){writes++;receivedId=JSON.parse(options.body).requestId;throw new TypeError('network response lost');}if(path.includes('/receipt?'))return Response.json({id:receivedId,status:'delivered'});return Response.json(state);};
  app.$('message').value='ONE_COMMAND';app.$('message').dispatchEvent(new app.window.Event('input'));app.$('message-form').dispatchEvent(new app.window.Event('submit',{cancelable:true}));await tick();
  assert.equal(writes,1);assert.equal(app.$('message').value,'');assert.equal(app.$('input-receipt-check').hidden,true);
  assert.ok(!app.window.localStorage.getItem('pocket-pending-inputs').includes('ONE_COMMAND'));
});

test('unconfirmed delivery blocks retries, survives reload as metadata and requires explicit screen acknowledgement',async t=>{
  const app=phone(t);await tick();
  const state={sessions:[{id:'aaa',name:'Codex',agent:'codex',pid:42,online:true,revision:'rev',screen:'ready',messages:[],choices:[],createdAt:new Date().toISOString()}],machine:'test',transport:'poll',permissions:{role:'controller',canLaunch:false,projects:[]}};
  app.window.acceptState(state);app.$('rooms').children[0].click();let writes=0;
  app.window.fetch=async()=>{writes++;throw new TypeError('offline');};
  assert.equal(await app.window.sendInput({type:'message',text:'PRIVATE_UNCERTAIN_COMMAND'}),false);
  assert.equal(app.$('send').disabled,true);const attempted=writes;
  assert.equal(await app.window.sendInput({type:'message',text:'duplicate'}),false);assert.equal(writes,attempted);
  const saved=app.window.localStorage.getItem('pocket-pending-inputs');assert.ok(!saved.includes('PRIVATE_UNCERTAIN_COMMAND'));
  const restored=phone(t,{pendingInputs:saved,state});let submitted=0,acknowledged=0;
  restored.window.fetch=async(path,options={})=>{if(path.endsWith('/input'))submitted++;if(path.includes('/receipt?'))return Response.json({status:'delivered'});if(path.endsWith('/receipt')){acknowledged++;assert.equal(JSON.parse(options.body).confirmed,true);return Response.json({ok:true});}return Response.json(state);};
  restored.window.confirm=()=>true;await tick();restored.$('rooms').children[0].click();
  assert.equal(restored.$('send').disabled,true);restored.$('input-receipt-check').click();await tick();
  assert.equal(restored.window.document.querySelector('.raw-screen').open,true);restored.$('input-receipt-check').click();await tick();
  assert.equal(submitted,0);assert.equal(acknowledged,1);assert.equal(restored.$('send').disabled,false);
});

test('corrupt encrypted drafts are not overwritten; explicit draft-only reset preserves registration flow',async t=>{
  const state={sessions:[{id:'aaa',name:'Codex',agent:'codex',pid:42,online:true,revision:'rev',messages:[],choices:[],createdAt:new Date().toISOString()}],machine:'test',transport:'poll',permissions:{role:'controller',canLaunch:false,projects:[]}};
  const app=phone(t,{state,draftReadError:true});await tick();app.$('rooms').children[0].click();await tick();
  assert.equal(await app.window.pocketBeforeUpdate(),false);assert.equal(app.savedDrafts.length,0);assert.equal(app.$('reset-local-drafts').hidden,false);
  app.$('message').value='복구 중 새로 쓴 초안';app.$('message').dispatchEvent(new app.window.Event('input'));await tick();assert.equal(app.savedDrafts.length,0);
  app.window.confirm=()=>true;app.$('reset-local-drafts').click();await tick();assert.equal(await app.window.pocketBeforeUpdate(),true);assert.equal(app.$('reset-local-drafts').hidden,true);assert.equal(app.$('app').hidden,false);assert.equal(app.$('message').value,'복구 중 새로 쓴 초안');
});

test('unchanged state refresh preserves the focused choice and all room drafts restore from encrypted state',async t=>{
  const room=id=>({id,name:id,agent:'codex',pid:42,online:true,revision:id+'-rev',messages:[],choices:[{number:1,label:'One',selected:true},{number:2,label:'Other',kind:'other',selected:false}],createdAt:new Date().toISOString()});
  const state={sessions:[room('aaa'),room('bbb')],machine:'test',transport:'poll',permissions:{role:'controller',canLaunch:false,projects:[]}};
  const app=phone(t,{state,storedDraftState:{drafts:[['aaa','draft A'],['bbb','draft B']],selectedId:'aaa',chatOpen:true}});await tick();
  assert.equal(app.$('message').value,'draft A');const choice=app.$('choices').querySelector('button');choice.focus();app.window.acceptState(state);assert.equal(app.window.document.activeElement,choice);
  app.$('rooms').children[1].click();assert.equal(app.$('message').value,'draft B');assert.equal(await app.window.pocketBeforeUpdate(),true);assert.equal(app.savedDrafts.at(-1).drafts.length,2);assert.equal(app.window.sessionStorage.getItem('pocket-update-state'),null);
});

test('delivery remains recorded until encrypted draft cleanup commits, including a crash and later edits',async t=>{
  const state={sessions:[{id:'aaa',name:'Codex',agent:'codex',pid:42,online:true,revision:'rev',screen:'received once',messages:[],choices:[],createdAt:new Date().toISOString()}],machine:'test',transport:'poll',permissions:{role:'controller',canLaunch:false,projects:[]}};
  const app=phone(t,{state});await tick();app.$('rooms').children[0].click();app.$('message').value='COMMAND_ALREADY_DELIVERED';app.$('message').dispatchEvent(new app.window.Event('input'));await tick();
  const encryptedState=JSON.parse(JSON.stringify(app.savedDrafts.at(-1)));let releaseCleanup;const cleanup=new Promise(resolve=>releaseCleanup=resolve);
  app.window.saveDraftState=async()=>cleanup;app.window.fetch=async path=>Response.json(path==='/api/state'?state:{ok:true});
  app.$('message-form').dispatchEvent(new app.window.Event('submit',{cancelable:true}));await tick();
  const receiptMetadata=app.window.localStorage.getItem('pocket-pending-inputs');assert.equal(JSON.parse(receiptMetadata)[0].status,'delivered');assert.ok(!receiptMetadata.includes('COMMAND_ALREADY_DELIVERED'));
  for(const editLater of [false,true]){
    const restored=phone(t,{state,pendingInputs:receiptMetadata,storedDraftState:encryptedState});let repeats=0;
    restored.window.fetch=async path=>{if(path.endsWith('/input'))repeats++;return Response.json(path.includes('/receipt?')?{status:'delivered'}:path.endsWith('/receipt')?{ok:true}:state);};restored.window.confirm=()=>true;
    await tick();assert.equal(restored.$('message').value,'COMMAND_ALREADY_DELIVERED');assert.equal(restored.$('send').disabled,true);
    if(editLater){restored.$('message').value='NEW_DRAFT_AFTER_RESTORE';restored.$('message').dispatchEvent(new restored.window.Event('input'));}
    restored.$('input-receipt-check').click();await tick();restored.$('input-receipt-check').click();await tick();
    assert.equal(restored.$('message').value,editLater?'NEW_DRAFT_AFTER_RESTORE':'');assert.equal(repeats,0);assert.equal(restored.$('input-receipt-check').hidden,true);
  }
  releaseCleanup();await tick();assert.equal(app.$('input-receipt-check').hidden,true);
});
