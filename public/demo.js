(() => {
  const $ = id => document.getElementById(id), node = (tag, css, text) => { const el = document.createElement(tag); el.className = css; el.textContent = text; return el; };
  const rooms = [{ name: 'Codex · 프로젝트 화면', agent: 'codex', intro: '노트북에서 실행 중인 Codex의 예제 질문입니다.\n\n어떤 방식으로 진행할까요?', choices: true, messages: [] }, { name: 'Claude · 문서 작업', agent: 'claude', intro: '노트북에서 실행 중인 Claude의 예제 질문입니다.\n\n문서 작업을 어떤 방식으로 이어갈까요?', choices: true, messages: [] }];
  let current = 0;
  const drafts = new Map();
  const status = node('p', 'demo-caption', '노트북 터미널 대화와 번호 선택지를 체험하세요.'); status.id = 'demo-status'; status.setAttribute('role', 'status'); $('demo-form').after(status);
  function render() {
    rooms.forEach((room, index) => {
      let button = $('demo-rooms').children[index];
      if (!button) { button = node('button', 'room', ''); button.append(node('div', 'avatar' + (room.agent === 'claude' ? ' claude' : ''), room.agent === 'claude' ? '✳' : '⌘'), node('div', 'room-main', '')); button.onclick = () => { drafts.set(current, $('demo-text').value); current = index; document.querySelector('.app').classList.add('chat-open'); render(); button.focus(); }; $('demo-rooms').append(button); }
      button.classList.toggle('active', index === current); button.setAttribute('aria-pressed', String(index === current));
      const body = button.querySelector('.room-main'); body.replaceChildren(node('strong', 'room-name', room.name), node('span', 'room-preview', room.messages.at(-1)?.text || room.intro.split('\n')[0]));
      if (room.choices) body.append(node('span', 'room-tag', '응답이 필요해요'));
    });
    const room = rooms[current]; $('demo-name').textContent = room.name; $('demo-avatar').textContent = room.agent === 'claude' ? '✳' : '⌘'; $('demo-avatar').className = 'avatar' + (room.agent === 'claude' ? ' claude' : '');
    $('demo-text').value = drafts.get(current) || ''; $('demo-text').placeholder = room.other ? 'Other · 직접 입력할 답변' : '데모 메시지를 입력해 보세요';
    $('demo-messages').replaceChildren(node('div', 'chat-notice', '실제 작업을 바꾸지 않는 체험 화면입니다.'));
    for (const message of [{ role: 'agent', text: room.intro }, ...room.messages]) { const article = node('article', 'message ' + message.role, ''); article.append(node('span', 'speaker', message.role === 'user' ? '나' : room.agent === 'claude' ? 'Claude Code · 데모' : 'Codex · 데모'), node('div', 'bubble', message.text)); $('demo-messages').append(article); }
    $('demo-choices').replaceChildren();
    if (room.choices && !room.other) ['1. 변경안 먼저 보기', '2. 작업 이어가기', '3. Other · 직접 입력'].forEach((label, index) => { const button = node('button', 'choice-btn', label); button.onclick = () => { drafts.set(current, $('demo-text').value); if (index === 2) { room.other = true; status.textContent = '직접 입력할 답변을 적고 보내 주세요.'; render(); $('demo-text').focus(); return; } room.messages.push({ role: 'user', text: label }, { role: 'agent', text: '선택이 전달되는 흐름을 확인했어요.\n실제 앱에서는 이 버튼으로 노트북 터미널의 선택지에 응답합니다.' }); room.choices = false; render(); $('demo-text').focus(); }; $('demo-choices').append(button); });
    if (room.other) { const cancel = node('button', 'choice-btn', '← 번호 선택으로'); cancel.onclick = () => { drafts.set(current, $('demo-text').value); room.other = false; render(); $('demo-choices').firstElementChild.focus(); }; $('demo-choices').append(cancel); }
    $('demo-messages').scrollTop = $('demo-messages').scrollHeight;
  }
  $('demo-back').onclick = () => document.querySelector('.app').classList.remove('chat-open');
  $('demo-text').oninput = () => drafts.set(current, $('demo-text').value);
  $('demo-form').onsubmit = event => { event.preventDefault(); const text = $('demo-text').value.trim(); if (!text) return; const room = rooms[current]; if (room.choices && !room.other) { status.textContent = '번호를 고르거나 3번 Other로 직접 답변해 주세요.'; return; } room.messages.push({ role: 'user', text }, { role: 'agent', text: '메시지를 입력하고 답변을 확인하는 체험입니다.\n이 답변은 미리 작성된 데모이며 AI 요청이나 외부 전송은 발생하지 않았어요.' }); room.choices = false; room.other = false; drafts.delete(current); $('demo-text').value = ''; render(); status.textContent = '데모 답변을 반영했습니다.'; };
  $('demo-reset').onclick = () => { for (const room of rooms) { room.messages = []; room.choices = true; room.other = false; } drafts.clear(); current = 0; $('demo-text').value = ''; render(); status.textContent = '노트북의 예제 터미널을 처음 상태로 되돌렸습니다.'; };
  render();
})();
