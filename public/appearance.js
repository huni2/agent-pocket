(() => {
  const allowed = { theme: ['system', 'light', 'dark'], accent: ['blue', 'teal', 'plum'], density: ['comfortable', 'compact'] };
  let preference = { theme: 'system', accent: 'blue', density: 'comfortable' };
  try { const saved = JSON.parse(localStorage.getItem('pocket-appearance') || '{}'); for (const key of Object.keys(allowed)) if (allowed[key].includes(saved[key])) preference[key] = saved[key]; } catch {}
  function apply() { document.documentElement.dataset.theme = preference.theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' : preference.theme; document.documentElement.dataset.accent = preference.accent; document.documentElement.dataset.density = preference.density; }
  apply();
  const dialog = document.createElement('dialog'); dialog.id = 'appearance-dialog';
  dialog.innerHTML = '<h2>나에게 편한 포켓</h2><p>이 기기의 화면에만 적용합니다.</p><label>화면 밝기</label><div class="appearance-row" data-setting="theme"><button data-value="system">시스템</button><button data-value="light">밝게</button><button data-value="dark">어둡게</button></div><label>강조색</label><div class="appearance-row" data-setting="accent"><button data-value="blue">코발트</button><button data-value="teal">청록</button><button data-value="plum">자주</button></div><label>화면 밀도</label><div class="appearance-row" data-setting="density"><button data-value="comfortable">여유롭게</button><button data-value="compact">촘촘하게</button></div><p>서체는 설치된 KoPub을 우선 사용합니다. 폰트 파일의 앱·웹 임베딩은 별도 이용 조건 확인이 필요합니다.</p><button id="appearance-close" class="primary">적용 완료</button>';
  document.body.append(dialog);
  function mark() { for (const row of dialog.querySelectorAll('[data-setting]')) for (const button of row.querySelectorAll('button')) button.setAttribute('aria-pressed', String(preference[row.dataset.setting] === button.dataset.value)); }
  for (const row of dialog.querySelectorAll('[data-setting]')) for (const button of row.querySelectorAll('button')) button.onclick = () => { preference[row.dataset.setting] = button.dataset.value; apply(); mark(); try { localStorage.setItem('pocket-appearance', JSON.stringify(preference)); } catch {} };
  const open = () => { mark(); dialog.showModal(); };
  let triggers = [...document.querySelectorAll('[data-appearance-open]')];
  if (!triggers.length) { const button = document.createElement('button'); button.textContent = '화면 설정'; button.className = 'appearance-fab'; document.body.append(button); triggers = [button]; }
  for (const button of triggers) button.onclick = open;
  dialog.querySelector('#appearance-close').onclick = () => dialog.close();
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', apply);
})();
