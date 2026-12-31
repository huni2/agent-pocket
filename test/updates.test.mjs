import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const code = readFileSync(new URL('../public/update.js', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

test('failed asynchronous draft preservation prevents an update and keeps the current screen',async t=>{
  const dom=new JSDOM(html,{url:'https://phone.example.com/',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window;let htmlRequests=0;
  w.AbortSignal=AbortSignal;w.pocketUpdateContext=()=>({busy:false});w.pocketBeforeUpdate=async()=>{throw new Error('draft storage denied');};
  w.fetch=async path=>{if(path==='/version.json')return Response.json({version:'e'.repeat(16)});htmlRequests++;return new Response('unused');};w.eval(code);await tick();await w.pocketUpdater.apply();
  assert.equal(htmlRequests,0);assert.match(w.document.querySelector('#update-message').textContent,/현재 화면과 입력 내용은 유지/);assert.equal(w.document.querySelector('#apply-update').disabled,false);
});
test('new release is detected automatically; update waits for in-flight work and preserves state before reload', async t => {
  const console = new VirtualConsole(); let navigations = 0;
  console.on('jsdomError', error => { if (/navigation/.test(error.message)) navigations++; else throw error; });
  const dom = new JSDOM(html, { url: 'https://phone.example.com/', runScripts: 'outside-only', virtualConsole: console }); t.after(() => dom.window.close());
  const { window } = dom; let busy = true, saved = false; const version = 'f'.repeat(16);
  window.AbortSignal = AbortSignal; window.pocketUpdateContext = () => ({ busy }); window.pocketBeforeUpdate = () => { saved = true; return true; };
  window.fetch = async path => path === '/version.json' ? Response.json({ version }) : new Response(`<html data-app-version="${version}">`);
  window.eval(code); await tick();
  assert.equal(window.document.querySelector('#update-banner').hidden, false); assert.equal(window.document.querySelector('#apply-update').disabled, true);
  await window.pocketUpdater.apply(); assert.equal(saved, false);
  busy = false; await window.pocketUpdater.check(); assert.equal(window.document.querySelector('#apply-update').disabled, false);
  await window.pocketUpdater.apply(); assert.equal(saved, true); assert.equal(window.sessionStorage.getItem('pocket-updated-to'), version); assert.equal(navigations, 1);
});
test('offline update leaves the current app open and gives a retry message', async t => {
  const dom = new JSDOM(html, { url: 'https://phone.example.com/', runScripts: 'outside-only' }); t.after(() => dom.window.close());
  const { window } = dom; window.AbortSignal = AbortSignal; window.pocketUpdateContext = () => ({ busy: false });
  window.fetch = async () => { throw new Error('offline'); }; window.eval(code); await tick();
  await window.pocketUpdater.check(true); assert.match(window.document.querySelector('#update-message').textContent, /인터넷 연결/);
  assert.equal(window.sessionStorage.getItem('pocket-updated-to'), null);
});
