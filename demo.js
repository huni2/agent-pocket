(() => {
  const $ = id => document.getElementById(id), node = (tag, className, text) => { const element = document.createElement(tag); element.className = className; element.textContent = text; return element; };
  const seed = () => [
    { id: 'sample-one', name: '새 화면 아이디어', agent: 'Demo Assistant A', icon: 'A', status: '응답 대기', folder: 'C:\\Demo\\Projects\\sample', choices: ['미리보기 확인', '수정할 부분 보기'], messages: [{ role: 'assistant', text: '화면 구성을 작은 작업으로 나눠 봤어요.\n\n먼저 미리보기를 확인하거나, 수정할 부분부터 살펴볼 수 있습니다. 어떻게 이어갈까요?' }] },
    { id: 'sample-two', name: '하루 작업 정리', agent: 'Demo Assistant B', icon: 'B', status: '준비됨', folder: 'C:\\Demo\\Projects\\notes', choices: [], messages: [{ role: 'assistant', text: '오늘의 목표와 필요한 단계를 정리하는 가상 대화입니다.\n메시지를 입력해 작업 화면의 흐름을 체험해 보세요.' }] },
    { id: 'sample-three', name: '문서 초안 다듬기', agent: 'Demo Assistant A', icon: 'A', status: '준비됨', folder: 'C:\\Demo\\Projects\\docs', choices: [], messages: [{ role: 'assistant', text: '문서의 목차와 읽기 흐름을 정리하는 예제 작업입니다.\n실제 파일을 읽거나 수정하지 않습니다.' }] },
  ];
  let tasks = seed(), selected = tasks[0].id, voiceTimer, activity = [];
  function feedback(text) { $('feedback').textContent = text; }
  function log(text) { activity.unshift({ at: new Date().toLocaleTimeString('ko-KR', { hour12: false }), text }); activity = activity.slice(0, 30); renderActivity(); }
  function renderActivity() { $('activity-list').replaceChildren(...activity.map(item => { const row = node('div', 'activity-row', ''); row.append(node('time', '', item.at), node('span', '', item.text)); return row; })); }
  function render() {
    const current = tasks.find(task => task.id === selected) || tasks[0]; selected = current.id;
    $('task-count').textContent = tasks.length; $('waiting-count').textContent = tasks.filter(task => task.choices.length).length;
    $('tasks').replaceChildren(...tasks.map(task => { const button = node('button', 'task-item' + (task.id === selected ? ' active' : ''), ''); const body = node('div', 'task-copy', ''); body.append(node('strong', '', task.name), node('small', '', task.agent), node('span', 'task-chip' + (task.choices.length ? ' waiting' : ''), task.status)); button.append(node('div', 'task-icon', task.icon), body); button.onclick = () => { stopVoice(); selected = task.id; render(); feedback('가상 작업을 열었습니다. 실제 터미널 연결은 없습니다.'); }; return button; }));
    $('task-title').textContent = current.name; $('task-status').textContent = current.folder + ' · 가상 위치'; $('task-avatar').textContent = current.icon;
    $('messages').replaceChildren(...current.messages.map(message => { const article = node('article', 'message ' + message.role, ''); article.append(node('span', 'speaker', message.role === 'user' ? '나 · 목업 입력' : current.agent + ' · 준비된 데모 응답'), node('div', 'bubble', message.text)); return article; }));
    $('choices').replaceChildren(...current.choices.map(label => { const button = node('button', 'choice', label); button.onclick = () => { current.messages.push({ role: 'user', text: label }, { role: 'assistant', text: '선택 결과가 표시되는 예시입니다.\n실제 명령이나 API는 실행되지 않았습니다.' }); current.choices = []; current.status = '체험 중'; log('선택지 UI 체험'); render(); feedback('선택 결과를 목업 화면에 반영했습니다.'); }; return button; }));
    $('messages').scrollTop = $('messages').scrollHeight;
  }
  function stopVoice() { clearTimeout(voiceTimer); $('voice-preview').hidden = true; $('settings-voice-status').textContent = '실제 음성이 아닌 시각적 체험입니다.'; }
  function previewVoice() { if (!$('voice-enabled').checked) { feedback('읽어주기 상태 표시가 꺼져 있습니다. 환경 설정에서 켤 수 있습니다.'); return; } stopVoice(); $('voice-preview').hidden = false; $('voice-status').textContent = '가상 재생 중 · 소리 없음'; $('settings-voice-status').textContent = '가상 재생 상태를 표시하고 있어요. 음성은 재생되지 않습니다.'; log('읽어주기 상태 UI 체험 — 실제 TTS 미사용'); voiceTimer = setTimeout(() => { stopVoice(); feedback('읽어주기 UI 체험을 마쳤습니다. 실제 음성은 생성하지 않았습니다.'); }, 3500); }
  function page(name) { stopVoice(); for (const button of document.querySelectorAll('[data-page]')) { const active = button.dataset.page === name; button.classList.toggle('selected', active); if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); $('page-' + button.dataset.page).hidden = !active; } }
  for (const button of document.querySelectorAll('[data-page]')) button.onclick = () => page(button.dataset.page);
  $('message-form').onsubmit = event => { event.preventDefault(); const text = $('message').value.trim(); if (!text) return; const current = tasks.find(task => task.id === selected); current.messages.push({ role: 'user', text }, { role: 'assistant', text: '메시지를 보내고 응답을 확인하는 UI 체험입니다.\n이 답변은 미리 작성된 예시이며 AI 요청·실제 전송은 발생하지 않았습니다.' }); current.messages = current.messages.slice(-40); $('message').value = ''; log('메시지 UI 체험 — 내용은 활동 기록에 저장하지 않음'); render(); feedback('입력 내용을 이 페이지의 가상 대화에만 표시했습니다.'); };
  $('read-response').onclick = $('voice-sample').onclick = previewVoice; $('voice-stop').onclick = stopVoice; $('voice-enabled').onchange = stopVoice;
  for (const row of document.querySelectorAll('[data-setting]')) for (const button of row.querySelectorAll('[data-value]')) button.onclick = () => { document.documentElement.dataset[row.dataset.setting] = button.dataset.value; for (const item of row.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === button)); feedback('체험 화면 설정을 적용했습니다. 새로고침하면 기본값으로 돌아갑니다.'); };
  $('new-task').onclick = () => { $('task-name').value = ''; $('task-dialog').showModal(); $('task-name').focus(); }; $('cancel-task').onclick = () => $('task-dialog').close();
  $('task-form').onsubmit = event => { event.preventDefault(); const name = $('task-name').value.trim(); if (!name) return; const id = 'mock-' + (tasks.length + 1); tasks.push({ id, name, agent: 'Demo Assistant', icon: '+', status: '준비됨', folder: 'C:\\Demo\\Projects\\' + $('task-template').value, choices: [], messages: [{ role: 'assistant', text: '가상 작업을 추가했습니다.\n실제 폴더·터미널·프로세스는 만들지 않습니다.' }] }); selected = id; $('task-dialog').close(); log('가상 작업 추가'); render(); feedback('가상 작업을 추가했습니다.'); };
  $('reset-demo').onclick = () => { stopVoice(); tasks = seed(); selected = tasks[0].id; activity = []; $('message').value = ''; page('workspace'); log('체험 초기화'); render(); feedback('예제 작업을 처음 상태로 되돌렸습니다.'); };
  log('Windows 데스크톱 목업 열림'); render();
})();
