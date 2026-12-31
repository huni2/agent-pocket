import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bridge } from '../src/native.mjs';
import { parseChoices } from '../src/screen.mjs';

const fixture = fileURLToPath(new URL('../test-output/ConsoleFixture.exe', import.meta.url));
test('Windows stalled input: text remains uncertain and submit Enter is never queued',{skip:process.platform!=='win32'||!existsSync(fixture),timeout:15000},async t=>{
  const p=await bridge({op:'launch',executable:fixture,arguments:'--paste-stall',cwd:fileURLToPath(new URL('../test-output/',import.meta.url))});t.after(()=>{try{process.kill(p.pid);}catch{}});
  let snap;for(let i=0;i<30;i++){snap=await bridge({op:'snapshot',...p});if(snap.text.includes('PASTE_STALL_READY'))break;await new Promise(r=>setTimeout(r,50));}
  assert.ok(snap.text.includes('PASTE_STALL_READY'));await assert.rejects(bridge({op:'write',...p,expectedScreen:snap.text,text:'do not submit'}),/submit was not sent/);
  for(let i=0;i<25;i++){snap=await bridge({op:'snapshot',...p});if(snap.text.includes('NO_SUBMIT_ENTER'))break;await new Promise(r=>setTimeout(r,50));}
  assert.ok(snap.text.includes('NO_SUBMIT_ENTER'));assert.ok(!snap.text.includes('UNEXPECTED_SUBMIT_ENTER'));
});
for(const mode of ['--paste-burst','--paste-burst-slow'])test(`Windows ${mode}: text settles before exactly one submit Enter`,{skip:process.platform!=='win32'||!existsSync(fixture),timeout:15000},async t=>{
  const p=await bridge({op:'launch',executable:fixture,arguments:mode,cwd:fileURLToPath(new URL('../test-output/',import.meta.url))});t.after(()=>{try{process.kill(p.pid);}catch{}});
  let snap;for(let i=0;i<30;i++){snap=await bridge({op:'snapshot',...p});if(snap.text.includes('PASTE_BURST_READY'))break;await new Promise(r=>setTimeout(r,50));}
  assert.ok(snap.text.includes('PASTE_BURST_READY'));await bridge({op:'write',...p,expectedScreen:snap.text,text:'한글 message 123'});
  for(let i=0;i<25;i++){snap=await bridge({op:'snapshot',...p});if(snap.text.includes('received:'))break;await new Promise(r=>setTimeout(r,50));}
  assert.ok(!snap.text.includes('ENTER_AS_NEWLINE'),'Submit Enter must not join the paste burst');assert.ok(snap.text.includes('received:한글 message 123'));
});
test('Windows: launch, attach to existing console, stale refusal, arrow selection, Korean message, PID identity guard', { skip: process.platform !== 'win32' || !existsSync(fixture), timeout: 25000 }, async t => {
  const p = await bridge({ op: 'launch', executable: fixture, cwd: fileURLToPath(new URL('../test-output/', import.meta.url)) });
  t.after(() => { try { process.kill(p.pid); } catch {} }); // Only our own disposable fixture.
  async function waitFor(check) {
    let snap;
    for (let i=0;i<35;i++) { snap = await bridge({ op: 'snapshot', ...p }); if (check(snap.text)) return snap; await new Promise(r => setTimeout(r, 100)); }
    assert.fail('Fixture did not reach expected state');
  }
  const initial = await waitFor(text => text.includes('1. Allow once'));
  assert.equal((await bridge({ op: 'probe', ...p })).inputReady, true);
  assert.equal(parseChoices(initial.text).length, 2);
  await assert.rejects(bridge({ op: 'key', ...p, expectedScreen: 'old screen', key: 'enter' }), /STALE_SCREEN/);
  await assert.rejects(bridge({ op: 'key', ...p, identity: 'reused-pid', expectedScreen: initial.text, key: 'enter' }), /process has changed/);
  try { await bridge({ op: 'choice', ...p, expectedScreen: initial.text, delta: 1 }); }
  catch (error) { const actual = await bridge({ op: 'snapshot', ...p }); throw new Error(`choice: ${error.message}; expected=${JSON.stringify(initial.text)} actual=${JSON.stringify(actual.text)}`); }
  const prompt = await waitFor(text => text.includes('selected:deny') && text.includes('Type a message:'));
  try { await bridge({ op: 'write', ...p, expectedScreen: prompt.text, text: '안녕하세요 pocket 123' }); }
  catch (error) { const actual = await bridge({ op: 'snapshot', ...p }); throw new Error(`write: ${error.message}; expected=${JSON.stringify(prompt.text)} actual=${JSON.stringify(actual.text)}`); }
  const final = await waitFor(text => text.includes('received:'));
  assert.ok(final.text.includes('received:안녕하세요 pocket 123'), 'Unicode input must arrive exactly once and without corruption');
});
test('Windows VT input mode accepts Korean text through the existing-console bridge', { skip: process.platform !== 'win32' || !existsSync(fixture), timeout: 15000 }, async t => {
  const p = await bridge({ op: 'launch', executable: fixture, arguments: '--vt', cwd: fileURLToPath(new URL('../test-output/', import.meta.url)) });
  t.after(() => { try { process.kill(p.pid); } catch {} });
  let snap;
  for (let i=0;i<30;i++) { snap = await bridge({ op: 'snapshot', ...p }); if(snap.text.includes('VT_INPUT_READY')) break; await new Promise(r=>setTimeout(r,100)); }
  assert.ok(snap.text.includes('VT_INPUT_READY'));
  assert.equal((await bridge({ op: 'probe', ...p })).inputMode & 512, 512);
  await bridge({ op: 'write', ...p, expectedScreen: snap.text, text: '기존 터미널 한글 123' });
  for (let i=0;i<30;i++) { snap = await bridge({ op: 'snapshot', ...p }); if(snap.text.includes('received:기존 터미널 한글 123')) return; await new Promise(r=>setTimeout(r,100)); }
  assert.fail('VT input did not arrive');
});

test('Windows VT mode: arrow selection reaches numbered Other and accepts Korean free text', {skip:process.platform!=='win32'||!existsSync(fixture),timeout:15000},async t=>{
  const p=await bridge({op:'launch',executable:fixture,arguments:'--vt-question',cwd:fileURLToPath(new URL('../test-output/',import.meta.url))});t.after(()=>{try{process.kill(p.pid);}catch{}});
  async function until(check){for(let i=0;i<35;i++){const snap=await bridge({op:'snapshot',...p});if(check(snap.text))return snap;await new Promise(resolve=>setTimeout(resolve,100));}assert.fail('VT menu did not reach the expected state');}
  let snap=await until(text=>text.includes('3. Other'));assert.equal(parseChoices(snap.text).length,3);assert.equal((await bridge({op:'probe',...p})).inputMode&512,512);
  await bridge({op:'choice',...p,delta:2,expectedScreen:snap.text});snap=await until(text=>text.includes('selected:other')&&text.includes('Type a message:'));
  await bridge({op:'write',...p,text:'Other 직접 입력 확인',expectedScreen:snap.text});await until(text=>text.includes('received:Other 직접 입력 확인'));
});
