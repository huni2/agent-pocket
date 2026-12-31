const result = document.querySelector('#result');
async function check() {
  const rows = ['인터넷 종류: ' + (navigator.connection?.type || '브라우저에서 제공하지 않음')]; result.textContent = rows.join('\n');
  for (const [label, path] of [['화면 코드', '/app.js?v=2'], ['QR 처리', '/pairing.js?v=2'], ['패스키 모듈', '/webauthn.js?v=2'], ['중계 연결', '/_relay/status'], ['노트북 응답', '/healthz']]) {
    const at = performance.now();
    try { const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(12000) }); rows.push(`${label}: HTTP ${response.status} · ${Math.round(performance.now() - at)}ms`); }
    catch (e) { rows.push(`${label}: 실패 · ${e.name}`); }
    result.textContent = rows.join('\n');
  }
}
check();
