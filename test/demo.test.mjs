import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
test('public demo sends no API requests and supports choices, message composition and appearance settings', t => {
  const dom = new JSDOM(readFileSync(new URL('../public/demo.html', import.meta.url), 'utf8'), { url: 'https://demo.example.com/demo', runScripts: 'outside-only' }); t.after(() => dom.window.close());
  const { window } = dom; let requests = 0;
  window.fetch = () => { requests++; throw new Error('Demo must never make API calls'); }; window.matchMedia = () => ({ matches: false, addEventListener: () => {} }); window.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  window.eval(readFileSync(new URL('../public/demo.js', import.meta.url), 'utf8')); window.eval(readFileSync(new URL('../public/appearance.js', import.meta.url), 'utf8'));
  window.document.querySelector('#demo-rooms button').click(); window.document.querySelector('#demo-choices button').click();
  assert.match(window.document.querySelector('#demo-messages').textContent, /선택이 전달/);
  window.document.querySelector('#demo-text').value = '가짜 개인 정보'; window.document.querySelector('#demo-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  assert.match(window.document.querySelector('#demo-messages').textContent, /외부 전송은 발생하지/);
  window.document.querySelector('[data-appearance-open]').click(); window.document.querySelector('[data-setting="accent"] [data-value="teal"]').click();
  assert.equal(window.document.documentElement.dataset.accent, 'teal'); assert.match(window.localStorage.getItem('pocket-appearance'), /teal/); assert.equal(requests, 0);
});

test('Codex and Claude demos expose 1/2/3 Other and keep drafts with the selected terminal', t => {
  const dom = new JSDOM(readFileSync(new URL('../public/demo.html', import.meta.url), 'utf8'), { url: 'https://demo.example.com/demo', runScripts: 'outside-only', pretendToBeVisual: true }); t.after(() => dom.window.close());
  const w = dom.window, $ = id => w.document.getElementById(id); let requests = 0;
  w.fetch = () => { requests++; throw new Error('No network in demo'); };
  w.eval(readFileSync(new URL('../public/demo.js', import.meta.url), 'utf8'));
  const buttons = [...$('demo-rooms').children];
  for (const button of buttons) { button.focus(); button.click(); assert.equal(w.document.activeElement, button); assert.equal($('demo-choices').children.length, 3); assert.match($('demo-choices').lastElementChild.textContent, /3\. Other/); }
  buttons[0].click(); $('demo-text').value = 'Codex draft'; buttons[1].click(); assert.equal($('demo-text').value, '');
  $('demo-choices').lastElementChild.click(); assert.equal(w.document.activeElement, $('demo-text'));
  $('demo-text').value = 'Claude Other answer'; $('demo-form').dispatchEvent(new w.Event('submit', { cancelable:true }));
  assert.match($('demo-messages').textContent, /Claude Other answer/);
  buttons[0].click(); assert.equal($('demo-text').value, 'Codex draft'); assert.ok(!$('demo-messages').textContent.includes('Claude Other answer'));
  $('demo-reset').click(); assert.equal($('demo-text').value, ''); assert.equal($('demo-choices').children.length, 3); assert.equal(requests,0);
});
