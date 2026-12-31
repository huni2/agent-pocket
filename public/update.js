(() => {
  const current = document.documentElement.dataset.appVersion || '', banner = document.querySelector('#update-banner'), label = document.querySelector('#update-message'), button = document.querySelector('#apply-update'), checkButton = document.querySelector('#check-update');
  let available = '', checking = false, applying = false;
  function render() {
    if (!available) return;
    const busy = window.pocketUpdateContext?.().busy !== false;
    banner.hidden = false; button.hidden = false; button.disabled = busy || applying;
    label.textContent = applying ? '새 버전을 적용하고 있어요…' : busy ? '새 버전이 있어요. 전송·인증·폴더 작업이 끝나면 업데이트할 수 있어요.' : '새 버전이 준비됐어요. 입력 중인 메시지를 보관하고 업데이트합니다.';
    button.textContent = applying ? '업데이트 중…' : '지금 업데이트';
  }
  async function check(manual = false) {
    if (checking || applying) return;
    checking = true;
    if (manual) checkButton.textContent = '확인 중…';
    try {
      const response = await fetch('/version.json', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('version unavailable');
      const info = await response.json();
      if (typeof info.version !== 'string' || !/^[a-f0-9]{16}$/.test(info.version)) throw new Error('invalid version');
      if (info.version !== current) { available = info.version; render(); }
      else if (manual) { banner.hidden = false; label.textContent = '최신 버전을 사용하고 있어요.'; button.hidden = true; }
      checkButton.textContent = '업데이트 확인';
    } catch { if (manual) { banner.hidden = false; label.textContent = '업데이트를 확인하지 못했어요. 인터넷 연결 후 다시 눌러 주세요.'; button.hidden = true; } checkButton.textContent = '업데이트 다시 확인'; }
    finally { checking = false; }
  }
  async function apply() {
    if (!available || applying || window.pocketUpdateContext?.().busy !== false) { render(); return; }
    applying = true; render();
    try {
      if (await window.pocketBeforeUpdate?.() !== true) throw new Error('draft not saved');
      const response = await fetch('/?update=' + available, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      const html = await response.text();
      if (!response.ok || !html.includes('data-app-version="' + available + '"')) throw new Error('release not ready');
      if (await window.pocketBeforeUpdate?.() !== true) throw new Error('state changed during update');
      sessionStorage.setItem('pocket-updated-to', available);
      window.location.reload();
    } catch { applying = false; render(); label.textContent = '업데이트를 적용하지 못했어요. 현재 화면과 입력 내용은 유지됩니다. 다시 시도해 주세요.'; }
  }
  button.onclick = apply; checkButton.onclick = () => check(true);
  document.querySelector('#dismiss-update').onclick = () => { banner.hidden = true; };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void check(); });
  window.addEventListener('online', () => check());
  navigator.serviceWorker?.addEventListener('message', event => { if (event.data?.type === 'POCKET_VERSION') void check(); });
  setInterval(() => { if (!document.hidden) void check(); }, 45000);
  setInterval(() => { if (available && !banner.hidden) render(); }, 1000);
  try { if (sessionStorage.getItem('pocket-updated-to') === current) { sessionStorage.removeItem('pocket-updated-to'); banner.hidden = false; label.textContent = '업데이트 완료. 이전 작업을 이어가세요.'; button.hidden = true; } } catch {}
  window.pocketUpdater = { check, apply, version: current };
  void check();
})();
