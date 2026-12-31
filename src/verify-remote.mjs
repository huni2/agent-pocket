import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { bridge } from './native.mjs';
import { secureTestClient } from './secure-test-client.mjs';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function verifyRemote({ app, origin, root, notebookKey }) {
  const fixturePath = join(root, 'test-output', 'ConsoleFixture.exe');
  if (!existsSync(fixturePath)) throw new Error('scripts/checks.ps1을 먼저 실행하세요.');
  let fixture, room; const request = await secureTestClient({ origin, notebookKey });
  async function until(check) {
    for (let i = 0; i < 30; i++) {
      await app.store.refresh(room.id);
      const response = await request('/api/state'); if (!response.ok) throw new Error(`Remote state: ${response.status}`);
      const state = await response.json(), current = state.sessions.find(s => s.id === room.id);
      if (check(current)) return current; await wait(300);
    }
    throw new Error('원격 콘솔 응답을 확인하지 못했습니다.');
  }
  try {
    if ((await request('/api/state', { anonymous: true })).status !== 401) throw new Error('인증 없는 접속이 차단되지 않았습니다.');
    const ticket = app.access.issueTicket();
    const pair = await request('/api/pair', { method: 'POST', anonymous: true, body: { ticket: ticket.ticket, name: '격리 검증 기기' } });
    if (!pair.ok) throw new Error(`원격 인증 실패: ${pair.status}`);
    if (pair.headers.has('set-cookie')) throw new Error('내부 인증 쿠키가 암호화 채널 밖으로 노출됐습니다.');
    const registration = await pair.json();
    const credential = await request('/api/pair/credential', { method: 'POST', body: { response: { id: 'isolated-fixture-credential', fixture: true, challenge: registration.options.challenge } } });
    if (!credential.ok) throw new Error('검증용 기기 등록에 실패했습니다.');
    if ((await request('/api/state')).status !== 401) throw new Error('노트북 승인 전에 접속이 허용됐습니다.');
    fixture = await bridge({ op: 'launch', executable: fixturePath, arguments: '--question', cwd: join(root, 'test-output') }); await wait(300);
    room = await app.store.register({ ...fixture, agent: 'codex' }, '원격 검증 · 테스트 콘솔', 'launched');
    app.access.decide(registration.id, true, { role: 'viewer', sessionIds: [room.id] });
    const approved = await request('/api/pair/status'); if (!approved.ok || (await approved.json()).status !== 'approved') throw new Error('승인 후 인증에 실패했습니다.');
    const viewerInput = await request(`/api/sessions/${room.id}/input`, { method: 'POST', body: { type: 'key', key: 'enter', revision: 'irrelevant' } });
    if (viewerInput.status !== 403) throw new Error('보기 전용 기기의 입력이 차단되지 않았습니다.');
    if ((await request(`/api/sessions/${room.id}/receipt?id=${crypto.randomUUID()}`)).status!==403)throw new Error('Viewer could read controller delivery receipts');
    const device = app.access.devices.find(d => d.credential.id === 'isolated-fixture-credential');
    app.access.setPolicy(device.id, { role: 'controller', sessionIds: [room.id] });
    let current = await until(s => s?.choices.length === 3 && s.choices[2].kind === 'other');
    const legacy=await request(`/api/sessions/${room.id}/input`,{method:'POST',body:{type:'key',key:'enter',revision:current.revision}});if(legacy.status!==428)throw new Error('Outdated client was not refused before input');
    const choiceBody={type:'choice',number:3,revision:current.revision,requestId:crypto.randomUUID()};
    const choice = await request(`/api/sessions/${room.id}/input`, { method: 'POST', body:choiceBody });
    if (!choice.ok) throw new Error(`원격 선택지 전송 실패: ${choice.status}`);
    const repeat=await request(`/api/sessions/${room.id}/input`,{method:'POST',body:choiceBody});if(!repeat.ok||(await repeat.json()).receipt?.status!=='delivered')throw new Error('Repeated input did not return the saved delivery receipt');
    const receipt=await request(`/api/sessions/${room.id}/receipt?id=${choiceBody.requestId}`);if(!receipt.ok||(await receipt.json()).status!=='delivered')throw new Error('Receipt lookup failed');
    current = await until(s => s?.screen.includes('selected:other') && !s.inputPending);
    const text = '모바일 데이터 원격 한글 검증';
    const sent = await request(`/api/sessions/${room.id}/input`, { method: 'POST', body: { type: 'message', text, revision: current.revision,requestId:crypto.randomUUID() } });
    if (!sent.ok) throw new Error(`원격 한글 전송 실패: ${sent.status}`);
    await until(s => s?.screen.includes('received:' + text));
    const stale = await request(`/api/sessions/${room.id}/input`, { method: 'POST', body: { type: 'key', key: 'enter', revision: 'expired',requestId:crypto.randomUUID() } });
    if (stale.status !== 409) throw new Error('오래된 응답이 차단되지 않았습니다.');
    app.access.revoke(device.id); if ((await request('/api/state')).status !== 401) throw new Error('등록 해제가 즉시 반영되지 않았습니다.');
    console.log('PASS: encrypted external round-trip, one-use enrollment, PC approval, viewer restriction, scoped control, Korean command, stale-input rejection, revocation.');
  } finally {
    if (room) await app.store.detach(room.id);
    await request('/api/logout', { method: 'POST' }).catch(() => {});
    if (fixture) spawnSync('taskkill.exe', ['/PID', String(fixture.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  }
}
