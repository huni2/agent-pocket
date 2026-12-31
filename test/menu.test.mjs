import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChoices } from '../src/screen.mjs';
import { SessionStore } from '../src/sessions.mjs';

const question = `Which approach?
╭──────────────────────────────────────╮
│ ❯ 1. First approach                  │
│      Description of the first option │
│                                      │
│   2. Second approach                 │
│      A wrapped explanation           │
│      continues here                  │
│   3. Other (type your own answer)     │
╰──────────────────────────────────────╯
Enter to select`;

test('boxed numbered questions retain all options, wrapped descriptions and Other', () => {
  const choices = parseChoices(question);
  assert.deepEqual(choices.map(c => c.number), [1, 2, 3]);
  assert.equal(choices[0].selected, true);
  assert.equal(choices[0].description, 'Description of the first option');
  assert.equal(choices[1].description, 'A wrapped explanation\ncontinues here');
  assert.equal(choices[2].kind, 'other');
});

test('ANSI markers, parenthesized numbering and unnumbered free-text rows are preserved', () => {
  for (const marker of ['❯', '›', '>', '●', '→', '▸', '▶']) {
    const choices = parseChoices(`Question?\n  (1) Yes\n${marker} (2) No\n  Other`);
    assert.equal(choices.length, 3, marker);
    assert.equal(choices[1].selected, true, marker);
    assert.equal(choices[2].kind, 'other', marker);
  }
  assert.equal(parseChoices('\x1b[32m❯ 1. Yes\x1b[0m\n  2. Type something.')[1].kind, 'other');
});

test('ambiguous, multiple-selected, missing-number and ordinary prose are not clickable', () => {
  for (const text of [
    '1. First\n    Explanation\n2. Second\n3. Other',
    '> 1. First\n> 2. Second\n  3. Other',
    '> 1. First\n  3. Other',
    '> 1. First\n  2. Second\n  4. Other',
    '> 1. First\n  2. Second\nUnrecognized description\n  3. Other',
    '> 1. An old menu\n  2. Old second option\nNew question:\n1. New first\n2. New second',
  ]) assert.deepEqual(parseChoices(text), [], text);
});

test('Other uses its full-menu offset and still rejects a stale screen', async () => {
  const calls = [];
  let screen = question;
  const native = async req => {
    calls.push(req);
    return req.op === 'list' ? [{ pid: 42, identity: 'fixture', agent: 'claude' }] : { text: screen };
  };
  const store = new SessionStore({ native });
  const session = await store.attach({ pid: 42, identity: 'fixture' });
  assert.equal(session.choices.length, 3);
  await store.input(session.id, { type: 'choice', number: 3, revision: session.revision });
  assert.equal(calls.find(c => c.op === 'choice').delta, 2);
  assert.equal(calls.find(c => c.op === 'choice').expectedScreen, question);
  screen = 'Type your own answer:';
  await store.refresh(session.id);
  await assert.rejects(store.input(session.id, { type: 'message', text: 'my answer', revision: session.revision }), /STALE_SCREEN/);
  const current = store.list()[0];
  await store.input(session.id, { type: 'message', text: '직접 입력한 답변', revision: current.revision });
  assert.equal(calls.filter(c => c.op === 'write').length, 1);
  assert.equal(calls.find(c => c.op === 'write').text, '직접 입력한 답변');
});
