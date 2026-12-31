import { takePairingTicket } from './pairing.js?v=2';
import { pocketFetch, hasNotebookTrust, pinNotebookKey } from './secure.js';
const $ = selector => document.querySelector(selector);
const node = (tag, className, text) => { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; };
let sessions = [], selectedId = null, filter = 'all', events, pending = false, connected = false, renderedRevision = '', noticeTimers;
let lastChoices = new Map();
const inputFeedback = new Map();
function showInputFeedback(id, status = '', error = '') { inputFeedback.set(id, { status, error }); if (selectedId === id) { $('#send-status').textContent = status; $('#send-error').textContent = error; $('#send-error').hidden = !error; } }
let pollTimer, syncGeneration = 0, pollETag = '', starting;
let permissions = { role: 'viewer', canLaunch: false, projects: [] }, enrollmentTicket, enrollmentTimer;
let permissionSignature = '', acknowledgedRevision = '', ackPending = false;
let projectRootsSignature = '', folderGeneration = 0, folderState, enrollmentOptions, authenticating = false;
let installPrompt, stagingEnrollment;
try { const saved = JSON.parse(sessionStorage.getItem('pocket-update-state') || 'null'); if (saved) { if (typeof saved.draft === 'string') $('#message').value = saved.draft.slice(0, 8000); if (typeof saved.selectedId === 'string') selectedId = saved.selectedId; if (saved.chatOpen) $('#app').classList.add('chat-open'); sessionStorage.removeItem('pocket-update-state'); } } catch {}
window.pocketUpdateContext = () => ({ busy: pending || authenticating || Boolean(starting) || Boolean(enrollmentTicket) || Boolean(stagingEnrollment) || $('#connect-dialog').open || (!$('#pair-screen').hidden && (!$('#enrollment-note').hidden || !$('#pair-form').hidden)) });
window.pocketBeforeUpdate = () => { if (window.pocketUpdateContext().busy) return false; try { sessionStorage.setItem('pocket-update-state', JSON.stringify({ draft: $('#message').value, selectedId, chatOpen: $('#app').classList.contains('chat-open') })); return true; } catch { return false; } };
const installed = () => window.matchMedia('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: fullscreen)').matches || window.navigator.standalone === true;
function showInstall() { stopSync(); for (const id of ['boot-screen', 'pair-screen', 'offline-screen', 'app']) $('#' + id).hidden = true; $('#install-screen').hidden = false; }
async function stageEnrollment() {
  if (!enrollmentTicket) return;
  if (stagingEnrollment) return stagingEnrollment;
  stagingEnrollment = (async () => { $('#install-status').textContent = 'QR 연결 정보를 준비하고 있어요…'; try { await api('/pair', { method: 'POST', body: { ticket: enrollmentTicket, name: '내 휴대폰' } }); enrollmentTicket = null; $('#install-status').textContent = '연결 준비 완료. 설치한 포켓을 열면 등록을 이어갑니다. 15분 안에 완료해 주세요.'; } catch (e) { $('#install-status').textContent = e.message + ' 설치 후 새 QR을 스캔하면 기기 해제 없이 다시 시작할 수 있어요.'; } finally { stagingEnrollment = null; } })();
  return stagingEnrollment;
}
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; });
$('#install-app').onclick = async () => { if (installPrompt) { const prompt = installPrompt; installPrompt = null; await prompt.prompt(); } else { $('#install-status').textContent = 'Chrome 메뉴 ⋮ → 홈 화면에 추가 → 설치를 눌러 주세요. 카카오톡 안에서 열었다면 먼저 Chrome으로 열어 주세요.'; } await stageEnrollment(); };
window.addEventListener('appinstalled', () => { $('#install-status').textContent = '설치됐어요. 홈 화면의 포켓 아이콘을 열어 주세요.'; });
const selected = () => sessions.find(s => s.id === selectedId);
const time = value => value ? new Date(value).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
function toast(text) { $('#toast').textContent = text; $('#toast').hidden = false; clearTimeout(noticeTimers); noticeTimers = setTimeout(() => $('#toast').hidden = true, 5000); }
async function api(path, { method = 'GET', body } = {}) {
  const result = await pocketFetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const data = await result.json().catch(() => ({ error: `서버 응답을 읽지 못했어요. HTTP ${result.status}` }));
  if (!result.ok) { if (result.status === 401) showPair(); throw Object.assign(new Error(data.error || '연결을 확인하세요.'), { status: result.status, code: data.code, reference: data.reference }); }
  return data;
}
function stopSync() { events?.close(); clearTimeout(pollTimer); syncGeneration++; pollETag = ''; }
function showPair() { if (!installed()) { showInstall(); return; } const wasConnected = connected; stopSync(); connected = false; permissionSignature = ''; acknowledgedRevision = ''; $('#boot-screen').hidden = true; $('#app').hidden = true; $('#offline-screen').hidden = true; $('#install-screen').hidden = true; $('#pair-screen').hidden = false; if (wasConnected) $('#pair-error').textContent = '로그인이 만료됐거나 노트북에서 접속 권한이 변경됐습니다. 패스키로 다시 연결하세요.'; }
function beginPolling() {
  const generation = syncGeneration;
  async function poll() {
    if (generation !== syncGeneration) return;
    let failed = false;
    try {
      const response = await pocketFetch('/api/state', { headers: pollETag ? { 'If-None-Match': pollETag } : {}, signal: AbortSignal.timeout(12000) });
      if (generation !== syncGeneration) return;
      if (response.status === 401) { showPair(); return; }
      if (response.status !== 304) {
        if (!response.ok) throw new Error('연결 재시도 중');
        const data = await response.json();
        if (generation !== syncGeneration) return;
        pollETag = response.headers.get('ETag') || '';
        acceptState(data);
      }
      if (!connected) connection(true);
      void acknowledgePermissions(permissions.revision);
    } catch { if (generation === syncGeneration) { connection(false); failed = true; } }
    if (generation === syncGeneration) pollTimer = setTimeout(poll, failed ? 5000 : document.hidden ? 6000 : 1800);
  }
  pollTimer = setTimeout(poll, 100);
}
function avatar(agent) { return node('div', `avatar ${agent === 'claude' ? 'claude' : ''}`, agent === 'claude' ? '✳' : '⌘'); }
function connection(isConnected) {
  connected = isConnected;
  const el = $('#connection-state'); el.replaceChildren(node('i', 'live-dot'), document.createTextNode(isConnected ? '노트북 연결됨' : '재연결 중…'));
  renderChat();
}
async function acknowledgePermissions(revision) {
  if (!revision || revision === acknowledgedRevision || ackPending) return;
  ackPending = true;
  try { await api('/permissions/ack', { method: 'POST', body: { revision } }); acknowledgedRevision = revision; }
  catch { /* Retry on the next successful state update. */ }
  finally { ackPending = false; }
}
function acceptState(data) {
  permissions = data.permissions || { role: 'viewer', canLaunch: false, projects: [] };
  const signature = JSON.stringify([permissions, data.sessions.map(s => s.id).sort()]);
  const changed = Boolean(permissionSignature && permissionSignature !== signature);
  const summary = `${permissions.role === 'controller' ? '명령·선택지 제어 가능' : '보기 전용'} · 대화방 ${data.sessions.length}개 · 새 작업 ${permissions.canLaunch ? '허용' : '미허용'}`;
  if (changed) toast('노트북에서 변경한 권한이 적용됐어요. ' + summary);
  const status = `${changed ? '변경된 권한 적용 완료' : '현재 권한'}: ${summary}`;
  $('#permission-status').textContent = $('#chat-permission-status').textContent = status;
  permissionSignature = signature;
  $('#welcome-add').textContent = '새 작업 시작하기 ＋';
  const rootsSignature = JSON.stringify([permissions.projects, permissions.canLaunch, permissions.allowSubfolders]);
  if (projectRootsSignature !== rootsSignature) { projectRootsSignature = rootsSignature; $('#project-root').replaceChildren(...permissions.projects.map(path => { const option = node('option'); option.value = path; option.textContent = path; return option; })); $('#project-path').value = ''; folderState = null; if ($('#connect-dialog').open) void prepareLaunch(); }
  sessions = data.sessions; $('#machine-name').textContent = data.machine;
  for (const s of sessions) {
    const previous = lastChoices.get(s.id);
    const next = JSON.stringify(s.choices.map(c => c.label));
    if (previous !== undefined && previous !== next && s.choices.length && s.online) {
      navigator.vibrate?.(80);
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(`${s.name} · 응답이 필요해요`, { body: s.choices.map(c => c.label).join(' / '), tag: s.id, icon: '/icon.svg' });
    }
    lastChoices.set(s.id, next);
  }
  if (selectedId && !selected()) { selectedId = null; $('#app').classList.remove('chat-open'); }
  renderRooms(); renderChat();
  void acknowledgePermissions(permissions.revision);
}
function renderRooms() {
  $('#room-count').textContent = sessions.length;
  $('#waiting-count').textContent = sessions.filter(s => s.choices.length && s.online).length;
  const root = $('#rooms'); root.replaceChildren();
  const visible = sessions.filter(s => filter === 'all' || (s.choices.length && s.online));
  if (!visible.length) root.append(node('p', 'rooms-empty', filter === 'waiting' ? '지금은 응답이 필요한 작업이 없어요.' : '아직 공유된 대화방이 없어요.\n노트북 관리 화면에서 기존 작업을 공유하거나 새 작업 권한을 허용하세요.'));
  for (const s of visible) {
    const button = node('button', `room ${s.id === selectedId ? 'active' : ''}`); button.append(avatar(s.agent));
    const main = node('div', 'room-main'), top = node('div', 'room-top');
    top.append(node('span', 'room-name', s.name), node('span', 'room-time', time(s.updatedAt)));
    main.append(top, node('span', 'room-preview', s.messages.at(-1)?.text?.split('\n').filter(Boolean).at(-1) || '메시지를 보내 작업을 시작하세요.'));
    if (s.choices.length && s.online) main.append(node('span', 'room-tag', '응답이 필요해요'));
    else if (!s.online) main.append(node('span', 'room-tag', '연결 확인 필요'));
    button.append(main); button.onclick = () => { selectedId = s.id; renderedRevision = ''; $('#app').classList.add('chat-open'); renderRooms(); renderChat(); };
    root.append(button);
  }
}
function renderChat() {
  const s = selected(); $('#welcome').hidden = Boolean(s); $('#chat').hidden = !s;
  if (!s) return;
  const feedback = inputFeedback.get(s.id) || {}; $('#send-status').textContent = feedback.status || ''; $('#send-error').textContent = feedback.error || ''; $('#send-error').hidden = !feedback.error;
  $('#chat-name').textContent = s.name;
  $('#chat-status').textContent = `${s.agent === 'claude' ? 'Claude Code' : 'Codex'} · PID ${s.pid} · ${s.online ? (s.choices.length ? '응답 기다리는 중' : '터미널 연결됨') : '연결 끊김'}`;
  $('#chat-avatar').className = `avatar ${s.agent === 'claude' ? 'claude' : ''}`; $('#chat-avatar').textContent = s.agent === 'claude' ? '✳' : '⌘';
  const key = `${s.id}:${s.revision}:${s.messages.length}:${s.online}`;
  if (key !== renderedRevision) {
    const rawWasOpen = document.querySelector('.raw-screen')?.open || !$('#terminal-keys').hidden;
    const root = $('#messages'); const follow = root.scrollHeight - root.scrollTop - root.clientHeight < 130 || !renderedRevision;
    root.replaceChildren(node('div', 'date-divider', new Date(s.createdAt).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' })));
    root.append(node('div', 'chat-notice', '노트북의 실제 터미널과 연결되어 있어요. 에이전트 메시지는 현재 보이는 콘솔 내용을 읽어 표시합니다. 이전에 지나간 내용은 포함되지 않을 수 있어요.'));
    for (const m of s.messages) {
      const message = node('article', `message ${m.role}`);
      message.append(node('span', 'speaker', m.role === 'user' ? '나' : `${s.agent === 'claude' ? 'Claude Code' : 'Codex'} · 콘솔 업데이트`));
      message.append(node('div', 'bubble', m.text || '터미널이 시작되는 중입니다…'), node('time', '', time(m.at))); root.append(message);
    }
    if (s.screen) {
      const details = node('details', 'raw-screen'); details.open = rawWasOpen; details.append(node('summary', '', '현재 터미널 원문 보기'), node('pre', '', s.screen)); root.append(details);
    }
    if (follow) root.scrollTop = root.scrollHeight;
    renderedRevision = key;
  }
  const choices = $('#choices'); choices.replaceChildren();
  if (s.choices.length) {
    choices.append(node('div', 'choices-heading', '터미널에서 응답을 기다리고 있어요'));
    for (const c of s.choices) {
      const button = node('button', 'choice-btn'), copy = node('span', 'choice-copy');
      copy.append(node('span', 'choice-label', c.label));
      if (c.description) copy.append(node('small', 'choice-description', c.description));
      if (c.kind === 'other') copy.append(node('small', 'choice-description', '직접 입력 옵션 · 선택 후 터미널의 입력 안내를 확인하세요'));
      button.append(node('span', 'choice-num', String(c.number)), copy);
      button.setAttribute('aria-label', `${c.number}. ${c.label}${c.kind === 'other' ? ' · 직접 입력 옵션 선택' : ''}`);
      button.disabled = permissions.role !== 'controller' || pending || s.inputPending || !s.online || !connected;
      button.onclick = () => sendInput({ type: 'choice', number: c.number }, { id: s.id, revision: s.revision }); choices.append(button);
    }
  }
  $('#offline-note').hidden = s.online && connected;
  $('#offline-note').textContent = !connected ? '노트북과 다시 연결하고 있어요. 연결되면 전송할 수 있습니다.' : `연결을 확인하세요. ${s.error || ''}`;
  $('#message').disabled = permissions.role !== 'controller';
  $('#message').placeholder = permissions.role === 'controller' ? '에이전트에게 메시지 보내기…' : '보기 전용입니다. 노트북에서 제어 권한을 허용하세요.';
  $('#detach-room').disabled = permissions.role !== 'controller';
  $('#send').disabled = permissions.role !== 'controller' || pending || s.inputPending || !s.online || !connected;
  for (const button of document.querySelectorAll('[data-key]')) button.disabled = permissions.role !== 'controller' || pending || !s.online || !connected;
}
async function sendInput(input, context = {}) {
  const s = sessions.find(s => s.id === (context.id || selectedId)); if (!s || pending || !connected || (s.inputPending && input.type !== 'key')) return false;
  pending = true; showInputFeedback(s.id, '터미널에 전달하고 있어요…'); renderChat();
  try {
    await api(`/sessions/${s.id}/input`, { method: 'POST', body: { ...input, revision: context.revision || s.revision } });
    const choice = input.type === 'choice' && s.choices.find(c => c.number === input.number);
    showInputFeedback(s.id, choice?.kind === 'other' ? '직접 입력 옵션을 전달했어요. 최신 터미널 화면에서 입력 칸을 확인한 뒤 아래에 답변을 적어 보내세요.' : '터미널 입력을 전달했어요. 응답을 기다리고 있습니다.');
    try { acceptState(await api('/state')); } catch { showInputFeedback(s.id, '입력은 전달됐어요. 화면 연결을 다시 확인하고 있습니다. 같은 메시지를 반복 전송하지 마세요.'); }
    return true;
  } catch (error) {
    const detail = error.message.replace('STALE_SCREEN:', '') + (error.code ? ` [${error.code}${error.reference ? ' · ' + error.reference : ''}]` : '');
    showInputFeedback(s.id, '', detail); toast(detail);
    try { await api(`/sessions/${s.id}/refresh`, { method: 'POST' }); acceptState(await api('/state')); } catch {}
    return false;
  } finally { pending = false; renderChat(); }
}
async function start() {
  if (!installed()) { showInstall(); return; }
  try { if (!await hasNotebookTrust()) { showPair(); $('#auth-description').textContent = '처음 한 번, 노트북 관리 화면의 새 QR을 스캔해 암호화 연결을 설정해 주세요. 기존 패스키와 기기 등록은 유지됩니다.'; return; } } catch (e) { showPair(); $('#pair-error').textContent = e.message; return; }
  if (starting) return starting;
  starting = startConnection();
  try { return await starting; } finally { starting = null; }
}
async function startConnection() {
  stopSync();
  try {
    const state = await api('/state'); $('#boot-screen').hidden = true; $('#offline-screen').hidden = true; $('#pair-screen').hidden = true; $('#app').hidden = false; connection(true); acceptState(state); try { localStorage.setItem('pocket-registered', 'yes'); } catch {}
    if (state.transport === 'poll') { beginPolling(); return; }
    events = new EventSource('/api/events');
    events.addEventListener('state', event => { connection(true); acceptState(JSON.parse(event.data)); });
    events.onerror = () => connection(false);
  } catch (error) {
    if (error.status === 401) { await restoreEnrollment(); return; }
    connection(false);
    if ($('#app').hidden) { $('#boot-screen').hidden = true; $('#pair-screen').hidden = true; $('#offline-screen').hidden = false; }
    pollTimer = setTimeout(start, 5000);
  }
}
$('#retry-connect').onclick = start;
$('#pair-form').onsubmit = async event => {
  event.preventDefault(); const button = event.submitter; button.disabled = true; $('#pair-error').textContent = '';
  authenticating = true;
  try {
    if (!window.SimpleWebAuthnBrowser?.browserSupportsWebAuthn()) throw new Error('패스키 모듈을 불러오지 못했습니다. 크롬에서 앱을 새로 불러와 주세요.');
    const claim = enrollmentOptions ? { options: enrollmentOptions } : await api('/pair', { method: 'POST', body: { ticket: enrollmentTicket, name: $('#device-name').value } }); enrollmentTicket = null; enrollmentOptions = claim.options;
    $('#verification-code').textContent = claim.code;
    const response = await window.SimpleWebAuthnBrowser.startRegistration({ optionsJSON: claim.options });
    await api('/pair/credential', { method: 'POST', body: { response } }); enrollmentOptions = null; $('#pair-form').hidden = true; $('#passkey-login').hidden = true; $('#enrollment-note').hidden = false;
    await restoreEnrollment();
  }
  catch (error) { $('#pair-error').textContent = error.message; }
  finally { button.disabled = false; authenticating = false; }
};
$('#logout').onclick = async () => { try { await api('/logout', { method: 'POST' }); showPair(); } catch (e) { toast(e.message); } };
$('#passkey-login').onclick = async () => {
  const button = $('#passkey-login'); button.disabled = true; $('#pair-error').textContent = '';
  authenticating = true;
  try { if (!window.SimpleWebAuthnBrowser?.browserSupportsWebAuthn()) throw new Error('크롬에서 앱을 새로 불러와 주세요. 패스키 지원이 필요합니다.'); const options = await api('/auth/options', { method: 'POST', body: {} }); const response = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options.options }); await api('/auth/verify', { method: 'POST', body: { id: options.id, response } }); await start(); }
  catch (e) { $('#pair-error').textContent = e.name === 'NotAllowedError' ? '본인 확인이 취소됐어요. 다시 연결하기를 눌러 주세요. 기기를 해제할 필요는 없습니다.' : e.message; } finally { button.disabled = false; authenticating = false; }
};
async function restoreEnrollment() {
  clearTimeout(enrollmentTimer);
  try {
    const response = await pocketFetch('/api/pair/status', { signal: AbortSignal.timeout(10000) }); if (!response.ok) { $('#passkey-login').hidden = false; $('#enrollment-note').hidden = true; try { if (localStorage.getItem('pocket-registered')) $('#auth-description').textContent = '다시 오셨네요. 패스키로 연결하면 이전 작업과 권한을 그대로 이어갑니다. QR 재등록은 필요하지 않아요.'; } catch {} return; }
    const status = await response.json();
    if (status.status === 'approved') { $('#enrollment-note').hidden = true; $('#passkey-login').hidden = false; toast('노트북에서 등록을 승인했어요. 연결하고 있습니다.'); setTimeout(start, 0); return; }
    if (status.status === 'pending') { showPair(); $('#pair-form').hidden = true; $('#enrollment-note').hidden = false; $('#verification-code').textContent = status.code; enrollmentTimer = setTimeout(restoreEnrollment, 2000); }
    else if (status.status === 'credential') { enrollmentOptions = status.options; $('#pair-form').hidden = false; $('#passkey-login').hidden = false; $('#passkey-login').textContent = '기존 패스키로 연결'; $('#register-device').textContent = '처음 등록 · 패스키 만들기'; $('#auth-description').textContent = '암호화 연결을 준비했어요. 이미 등록했다면 기존 패스키로 연결하고, 처음이라면 새 패스키를 만들어 주세요.'; }
    else if (status.status === 'rejected') { $('#enrollment-note').hidden = true; $('#passkey-login').hidden = false; $('#pair-error').textContent = '기기 등록이 거절되었거나 인증이 완료되지 않았습니다. 새 QR로 다시 등록하세요.'; }
  } catch { enrollmentTimer = setTimeout(restoreEnrollment, 4000); }
}
for (const b of document.querySelectorAll('[data-filter]')) b.onclick = () => { filter = b.dataset.filter; for (const x of document.querySelectorAll('[data-filter]')) x.classList.toggle('active', x === b); renderRooms(); };
$('#back').onclick = () => $('#app').classList.remove('chat-open');
$('#refresh-room').onclick = async () => { try { await api(`/sessions/${selectedId}/refresh`, { method: 'POST' }); acceptState(await api('/state')); } catch (e) { toast(e.message); } };
$('#detach-room').onclick = async () => { if (!confirm('이 대화방 연결을 해제할까요? 실행 중인 에이전트는 종료하지 않습니다.')) return; try { await api(`/sessions/${selectedId}`, { method: 'DELETE' }); acceptState(await api('/state')); } catch (e) { toast(e.message); } };
$('#message-form').onsubmit = async event => { event.preventDefault(); const text = $('#message').value; if (!text.trim()) return; if (await sendInput({ type: 'message', text })) { $('#message').value = ''; $('#message').style.height = 'auto'; } };
$('#message').oninput = () => { $('#message').style.height = 'auto'; $('#message').style.height = `${Math.min($('#message').scrollHeight, 140)}px`; };
$('#message').onkeydown = event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !matchMedia('(pointer: coarse)').matches) { event.preventDefault(); $('#message-form').requestSubmit(); } };
$('#keys-toggle').onclick = () => {
  const keys = $('#terminal-keys'); keys.hidden = !keys.hidden;
  $('#keys-toggle').setAttribute('aria-expanded', String(!keys.hidden));
  if (!keys.hidden) { const raw = document.querySelector('.raw-screen'); if (raw) { raw.open = true; raw.scrollIntoView?.({ block: 'nearest' }); } }
};
for (const b of document.querySelectorAll('[data-key]')) b.onclick = () => { if (b.dataset.key !== 'interrupt' || confirm('현재 작업에 Ctrl+C를 보낼까요?')) sendInput({ type: 'key', key: b.dataset.key }); };
$('#notify-toggle').onclick = async () => {
  if (!('Notification' in window) || !window.isSecureContext) return toast('알림은 HTTPS로 연결한 Chrome에서 사용할 수 있습니다.');
  try { const permission = await Notification.requestPermission(); toast(permission === 'granted' ? '페이지가 연결된 동안 응답 요청을 알려드려요.' : '브라우저의 알림 권한을 확인하세요.'); } catch (e) { toast(e.message); }
};
async function connectedRoom(s) { selectedId = s.id; renderedRevision = ''; $('#connect-dialog').close(); $('#app').classList.add('chat-open'); acceptState(await api('/state')); }
function showFolder(data) {
  folderState = data; $('#project-path').value = data.cwd; $('#folder-name').textContent = data.name; $('#folder-path').textContent = data.cwd;
  $('#folder-up').disabled = !data.parent; $('#folder-create-toggle').hidden = !data.canCreate; $('#folder-create').hidden = true;
  const list = $('#folder-list'); list.replaceChildren();
  for (const folder of data.directories) { const button = node('button', 'folder-item'); button.type = 'button'; button.append(node('span', '', '▱ ' + folder.name), node('span', '', '›')); button.onclick = () => browseFolder(folder.path); list.append(button); }
  if (!data.directories.length) list.append(node('p', 'folder-empty', data.canCreate ? '하위 폴더가 없어요. 여기서 시작하거나 새 폴더를 만드세요.' : '이 폴더에서 바로 시작할 수 있어요.'));
  $('#launch-submit').disabled = false;
}
async function browseFolder(path) {
  const generation = ++folderGeneration; $('#launch-submit').disabled = true; $('#dialog-error').textContent = ''; $('#folder-list').replaceChildren(node('p', 'folder-empty', '폴더를 불러오고 있어요…'));
  try { const data = await api('/projects/list', { method: 'POST', body: { path } }); if (generation === folderGeneration) showFolder(data); }
  catch (e) { if (generation === folderGeneration) { $('#project-path').value = ''; $('#folder-list').replaceChildren(); $('#dialog-error').textContent = e.message; } }
}
async function prepareLaunch() { $('#launch-unavailable').hidden = permissions.canLaunch; $('#launch-form').hidden = !permissions.canLaunch; if (permissions.canLaunch) await browseFolder($('#project-root').value); }
function openDialog() { $('#dialog-error').textContent = ''; $('#launch-progress').textContent = ''; $('#connect-dialog').showModal(); void prepareLaunch(); }
$('#add-room').onclick = $('#welcome-add').onclick = openDialog;
$('#close-dialog').onclick = () => $('#connect-dialog').close();
$('#project-root').onchange = () => browseFolder($('#project-root').value);
$('#folder-up').onclick = () => { if (folderState?.parent) void browseFolder(folderState.parent); };
$('#folder-create-toggle').onclick = () => { $('#folder-create').hidden = !$('#folder-create').hidden; if (!$('#folder-create').hidden) $('#folder-new-name').focus(); };
$('#folder-new-name').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); $('#folder-create-confirm').click(); } };
$('#folder-create-confirm').onclick = async () => { const button = $('#folder-create-confirm'); button.disabled = true; $('#dialog-error').textContent = ''; try { const data = await api('/projects/create', { method: 'POST', body: { parent: $('#project-path').value, name: $('#folder-new-name').value } }); showFolder(data); $('#folder-new-name').value = ''; toast('새 폴더를 만들었어요. 이 폴더에서 작업을 시작하세요.'); } catch (e) { $('#dialog-error').textContent = e.message; } finally { button.disabled = false; } };
for (const button of document.querySelectorAll('[data-agent]')) button.onclick = () => { $('#agent').value = button.dataset.agent; for (const item of document.querySelectorAll('[data-agent]')) item.setAttribute('aria-pressed', String(item === button)); };
$('#launch-form').onsubmit = async event => { event.preventDefault(); const button = $('#launch-submit'); if (button.disabled || !$('#project-path').value) return; button.disabled = true; $('#dialog-error').textContent = ''; $('#launch-progress').textContent = '노트북에서 터미널을 시작하고 있어요. 잠시 기다려 주세요…'; try { const s = await api('/sessions/launch', { method: 'POST', body: { agent: $('#agent').value, cwd: $('#project-path').value, name: $('#project-name').value } }); await connectedRoom(s); toast('새 작업을 시작했어요.'); } catch (e) { $('#dialog-error').textContent = e.message; } finally { button.disabled = false; $('#launch-progress').textContent = ''; } };
document.addEventListener('visibilitychange', () => { if (!document.hidden && !authenticating && !enrollmentTicket) start(); });
window.addEventListener('online', start);
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(registration => registration.update()).catch(() => {});
async function handlePairingLink() {
  const notebookKey = new URLSearchParams(window.location.hash.slice(1)).get('key');
  const relayOrigin = new URLSearchParams(window.location.hash.slice(1)).get('relay') || location.origin;
  const legacy = new URLSearchParams(window.location.hash.slice(1)).has('pair');
  const ticket = takePairingTicket(window.location, path => history.replaceState(null, '', path));
  if (notebookKey && ticket) { try { await pinNotebookKey(notebookKey, relayOrigin); } catch (e) { installed() ? showPair() : showInstall(); $('#pair-error').textContent = $('#install-status').textContent = e.message; return true; } }
  if (!ticket) { if (legacy) { showPair(); $('#pair-error').textContent = '기존 연결 코드는 폐기됐습니다. 노트북 관리 화면에서 새 QR로 등록하세요.'; return true; } return false; }
  enrollmentTicket = ticket; if (!installed()) { showInstall(); void stageEnrollment(); return true; } showPair(); $('#pair-form').hidden = false; $('#passkey-login').hidden = false; $('#enrollment-note').hidden = true;
  $('#auth-description').textContent = '이 휴대폰의 패스키를 등록하고, 노트북에서 확인 번호를 승인해 주세요.';
  return true;
}
window.addEventListener('hashchange', async () => { if (!await handlePairingLink()) start(); });
handlePairingLink().then(handled => { if (!handled) start(); });
