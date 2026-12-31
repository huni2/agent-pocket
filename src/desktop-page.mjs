import { desktopLayout } from './desktop-layout.mjs';
import { readFileSync } from 'node:fs';
const themeCss = readFileSync(new URL('../public/theme.css', import.meta.url), 'utf8'), appearanceScript = readFileSync(new URL('../public/appearance.js', import.meta.url), 'utf8');
function desktopScript() {
  const $ = s => document.querySelector(s), el = (tag, text) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; };
  let last = '', state, qrUntil = 0;
  function page(name) { for (const button of document.querySelectorAll('[data-page]')) { const active = button.dataset.page === name; button.setAttribute('aria-selected', String(active)); $('#page-' + button.dataset.page).hidden = !active; } }
  for (const button of document.querySelectorAll('[data-page]')) button.onclick = () => page(button.dataset.page);
  async function api(path, body) { const response = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000) }); const data = await response.json(); if (!response.ok) throw new Error(data.error); return data; }
  function message(value, success = false) { $('#error').textContent = value; $('#error').style.color = success ? '#2d775f' : '#a14e3c'; }
  function sessionsSelector(selected = []) { const box = el('fieldset'); box.append(el('legend', '공유할 대화방')); for (const s of state.sessions) { const label = el('label'), check = el('input'); check.type = 'checkbox'; check.value = s.id; check.checked = selected.includes(s.id); label.append(check, document.createTextNode(`${s.name} · ${s.agent}`)); box.append(label); } if (!state.sessions.length) box.append(el('small', '아래에서 기존 터미널을 먼저 연결하세요.')); return box; }
  function selectedIds(box) { return [...box.querySelectorAll('input:checked')].map(c => c.value); }
  const results = { privacy: '기록 저장 설정을 적용했습니다.', 'history/clear': '저장된 대화 기록을 삭제했습니다. 현재 터미널은 계속 실행됩니다.', policy: '권한을 저장했습니다. 아래에서 휴대폰 적용 여부를 확인하세요.', decide: '기기 등록을 승인했습니다. 휴대폰 연결을 기다리고 있습니다.', attach: '터미널을 대화방으로 연결했습니다.', revoke: '기기 등록을 해제했습니다.', enabled: '원격 접속 설정을 변경했습니다.' };
  async function act(path, body, button) {
    if (button) button.disabled = true;
    message(path === 'policy' ? '권한을 저장하고 있습니다…' : '요청을 처리하고 있습니다…', true);
    try { await api(path, body); message(path === 'decide' && !body.approve ? '기기 등록 요청을 거절했습니다.' : results[path] || '완료했습니다.', true); last = ''; await refresh(); }
    catch (e) { message('처리하지 못했습니다. ' + e.message); }
    finally { if (button) button.disabled = false; }
  }
  function render() {
    $('#save-history').checked = state.privacy?.saveHistory !== false;
    $('#privacy-status').textContent = `${state.privacy?.encrypted ? '노트북 기록 암호화 사용 중' : '개발용 저장소 · 암호화 미적용'} · ${state.privacy?.encryptedTransport ? '전송 암호화 사용 중' : '로컬 개발 연결'}${state.privacy?.keyFingerprint ? ' · 노트북 키 ' + state.privacy.keyFingerprint : ''}`;
    let diagnostics = $('#input-diagnostics');
    if (!diagnostics) { diagnostics = el('details'); diagnostics.id = 'input-diagnostics'; $('#page-tasks').append(diagnostics); }
    diagnostics.replaceChildren(el('summary', '최근 메시지 전송 오류'));
    for (const error of (state.inputErrors || []).slice(-5).reverse()) { const row = el('article'); row.append(el('strong', `${error.agent || '터미널'} · ${error.code} · ${error.id}`), el('p', error.at), el('p', error.message), el('pre', error.detail)); diagnostics.append(row); }
    if (!state.inputErrors?.length) diagnostics.append(el('p', '기록된 전송 오류가 없습니다. 대화 본문과 인증 정보는 오류 기록에 넣지 않습니다.'));
    $('#enabled').textContent = state.enabled ? '원격 접속 전체 차단' : '원격 접속 다시 허용';
    const pending = $('#pending'); pending.replaceChildren();
    for (const p of state.pending) {
      const card = el('article'); card.append(el('h3', p.label), el('strong', '확인 번호 ' + p.code));
      if (p.relink) {
        const confirmation = el('label'), check = el('input'); check.type = 'checkbox'; confirmation.append(check, document.createTextNode('내 휴대폰의 번호와 같고 기기 키 변경을 요청했습니다.'));
        const allow = el('button', '기존 권한으로 이 기기 키 승인'), deny = el('button', '거절'); allow.disabled = true;
        check.onchange = () => { allow.disabled = !check.checked; }; allow.onclick = () => act('decide', { id: p.id, approve: true }, allow); deny.onclick = () => act('decide', { id: p.id, approve: false }, deny);
        card.append(el('p', '패스키 확인은 끝났지만 이 기기 키는 아직 승인되지 않았습니다. 승인하면 이전 기기의 로그인 세션은 종료됩니다.'), confirmation, allow, deny); pending.append(card); continue;
      }
      const selection = sessionsSelector(), confirmation = el('label'), check = el('input'); check.type = 'checkbox'; confirmation.append(check, document.createTextNode('휴대폰에 표시된 번호와 같습니다.'));
      const view = el('button', '보기 전용으로 승인'), control = el('button', '선택한 대화방 제어도 허용'), deny = el('button', '거절'); view.disabled = control.disabled = true;
      check.onchange = () => { view.disabled = control.disabled = !check.checked; };
      view.onclick = () => act('decide', { id: p.id, approve: true, policy: { role: 'viewer', sessionIds: selectedIds(selection) } }, view);
      control.onclick = () => act('decide', { id: p.id, approve: true, policy: { role: 'controller', sessionIds: selectedIds(selection) } }, control);
      deny.onclick = () => act('decide', { id: p.id, approve: false }, deny); card.append(selection, confirmation, view, control, deny); pending.append(card);
    }
    if (!state.pending.length) pending.append(el('p', '승인 대기 중인 기기가 없습니다.'));
    const devices = $('#devices'); devices.replaceChildren();
    for (const d of state.devices) {
      const card = el('article'); card.append(el('h3', d.label));
      const applied = Boolean(d.policyRevision && d.policyAppliedRevision === d.policyRevision);
      const status = el('p', applied ? `휴대폰에 권한 적용 완료 · ${new Date(d.policyAppliedAt).toLocaleTimeString('ko-KR', { hour12: false })}` : '권한 저장됨 · 휴대폰 적용 확인 대기 (연결되면 자동 반영)');
      status.dataset.deviceStatus = d.id;
      status.style.color = applied ? '#2d775f' : '#8b703a'; status.setAttribute('role', 'status'); card.append(status);
      const role = el('select');
      for (const [value, label] of [['viewer', '보기 전용'], ['controller', '명령·승인 허용']]) { const option = el('option', label); option.value = value; option.selected = d.role === value; role.append(option); }
      const summary = el('p', `${d.role === 'controller' ? '명령·선택지 전송 가능' : '보기 전용'} · 공유한 작업 ${d.sessionIds.length}개 · 새 작업 ${d.canLaunch ? '허용' : '미허용'}`); summary.className = 'device-summary'; card.append(summary);
      const settings = el('details'), heading = el('summary', '사용 범위 설정'); settings.append(heading);
      const selection = sessionsSelector(d.sessionIds), projects = el('textarea'); projects.rows = 2; projects.placeholder = '예: E:\\projects (한 줄에 폴더 하나)'; projects.value = d.projects.join('\n');
      const label = el('label'), launch = el('input'); launch.type = 'checkbox'; launch.checked = d.canLaunch; label.append(launch, document.createTextNode('아래 폴더에서 새 작업 시작도 허용'));
      const childLabel = el('label'), children = el('input'); children.type = 'checkbox'; children.checked = d.allowSubfolders === true; childLabel.append(children, document.createTextNode('하위 폴더 탐색·새 폴더 만들기도 허용'));
      const hint = el('p', '기본 폴더를 한 번 지정하면, 휴대폰에서 그 안의 프로젝트를 선택해 시작할 수 있어요. 위의 하위 폴더 옵션을 켜면 새 프로젝트 폴더도 만들 수 있습니다.'); hint.className = 'hint';
      const save = el('button', '권한 저장'), revoke = el('button', '이 기기 등록 해제');
      save.onclick = () => act('policy', { id: d.id, policy: { role: role.value, sessionIds: selectedIds(selection), canLaunch: launch.checked, allowSubfolders: children.checked, projects: projects.value.split('\n').map(s => s.trim()).filter(Boolean) } }, save);
      revoke.onclick = () => { if (confirm('이 인증 수단의 접속을 해제할까요? 진행 중인 CLI 작업은 종료하지 않습니다.')) act('revoke', { id: d.id }); };
      settings.append(el('p', '이 휴대폰에서 할 수 있는 일'), role, selection, label, projects, childLabel, hint, save); card.append(settings);
      const danger = el('details'); danger.append(el('summary', '기기 등록 해제'), revoke); card.append(danger); devices.append(card);
    }
    if (!state.devices.length) devices.append(el('p', '아직 등록한 기기가 없습니다.'));
  }
  async function refresh() { try { state = await api('status'); $('#desktop-connection').textContent = !state.enabled ? '원격 접속 차단됨' : state.connection === 'online' ? '● 노트북 연결됨' : '연결 확인 중'; const text = JSON.stringify({ ...state, devices: state.devices.map(({ policyAppliedAt, policyAppliedRevision, ...d }) => d) }); if (text !== last) { render(); last = text; } for (const status of document.querySelectorAll('[data-device-status]')) { const d = state.devices.find(d => d.id === status.dataset.deviceStatus); if (d?.policyAppliedRevision === d?.policyRevision && d?.policyRevision) { status.textContent = '휴대폰에 권한 적용 완료 · ' + new Date(d.policyAppliedAt).toLocaleTimeString('ko-KR', { hour12: false }); status.style.color = '#2d775f'; } } } catch (e) { $('#desktop-connection').textContent = '노트북 연결 끊김'; message(e.message); } }
  function qrClock() {
    if (!qrUntil) return;
    const seconds = Math.max(0, Math.ceil((qrUntil - Date.now()) / 1000));
    const until = new Date(qrUntil).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    $('#qr-note').textContent = seconds ? `남은 시간 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} · ${until} 만료 · 1회용` : '만료됨 · 새 QR을 만드는 중…';
  }
  async function qr() { try { const data = await api('qr', {}); $('#qr').src = data.image; qrUntil = data.expiresAt; qrClock(); } catch (e) { message(e.message); } }
  $('#new-qr').onclick = qr;
  $('#privacy-save').onclick = () => act('privacy', { saveHistory: $('#save-history').checked }, $('#privacy-save'));
  $('#clear-history').onclick = () => { if (confirm('저장된 최근 대화 기록을 삭제할까요? 실행 중인 터미널은 유지되며, 현재 보이는 화면은 계속 표시됩니다.')) act('history/clear', {}, $('#clear-history')); };
  $('#enabled').onclick = () => { if (state.enabled && !confirm('모든 휴대폰 접속을 차단할까요? 진행 중인 CLI 작업은 유지됩니다.')) return; act('enabled', { enabled: !state.enabled }); };
  $('#scan').onclick = async () => { const root = $('#processes'); root.replaceChildren(el('p', '터미널 확인 중…')); try { const data = await api('processes'); root.replaceChildren(); for (const p of data.processes) { const row = el('article'); row.append(el('strong', `${p.agent} · PID ${p.pid}`), el('pre', p.preview)); const button = el('button', p.available ? '대화방으로 연결' : '연결 불가'); button.disabled = !p.available; button.onclick = () => act('attach', { pid: p.pid, identity: p.identity }); row.append(button); root.append(row); } } catch (e) { message(e.message); } };
  async function start() {
    try {
      const cap = new URLSearchParams(location.hash.slice(1)).get('admin'); history.replaceState(null, '', '/'); if (cap) await api('auth', { cap });
      await refresh(); if (state.devices.length && !state.pending.length) page('devices'); await qr();
      setInterval(qrClock, 1000);
      setInterval(async () => { await refresh(); if (qrUntil && Date.now() >= qrUntil) await qr(); }, 2000);
    } catch (e) { message(e.message + ' show-qr.cmd로 관리 화면을 다시 여세요.'); }
  }
  start();
}
export function desktopPage(nonce) {
  return desktopLayout(nonce, desktopScript).replace('</style>', themeCss + '</style>').replace('</nav>', '<button data-page="privacy" aria-selected="false">④ 개인정보</button></nav>').replace('</main>', '<section id="page-privacy" class="panel" hidden><h2>기록과 개인정보</h2><p id="privacy-status" role="status"></p><label><input id="save-history" type="checkbox">최근 터미널 화면과 대화 기록 저장</label><p class="hint">끄면 연결에 필요한 작업 정보만 보관합니다. 저장 파일은 Windows 계정의 키로 암호화합니다. AI 서비스 자체의 데이터 설정은 별도로 관리하세요.</p><button id="privacy-save" class="primary">설정 저장</button><details><summary>저장된 대화 기록 삭제</summary><p>현재 실행 중인 터미널과 CLI 자체의 기록은 삭제하지 않습니다.</p><button id="clear-history">포켓의 대화 기록 삭제</button></details></section></main>').replace('</html>', '<script nonce="' + nonce + '">' + appearanceScript + '</script></html>');
}
