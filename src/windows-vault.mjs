import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export function vault(mode, value) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('../scripts/vault.ps1', import.meta.url)), '-Mode', mode], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = ''; const timer = setTimeout(() => { child.kill(); reject(new Error('Windows 보안 저장소 응답 시간이 초과됐습니다.')); }, 10000);
    child.on('error', error => { clearTimeout(timer); reject(error); }); child.stdin.on('error', () => {});
    child.stdout.on('data', data => output += data); child.stderr.on('data', () => {});
    child.on('close', code => { clearTimeout(timer); if (code === 0 && output.trim()) resolve(output.trim()); else reject(new Error('Windows 계정의 보안 저장소를 열지 못했습니다. 앱을 등록한 Windows 계정으로 실행하세요.')); });
    child.stdin.end(JSON.stringify({ value }));
  });
}
export async function loadRelayConfig(directory) {
  const file = join(directory, 'relay.json'), config = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (config.protectedSecret) return { url: config.url, secret: await vault('Unprotect', config.protectedSecret) };
  if (!/^[a-f0-9]{64}$/.test(config.secret)) throw new Error('Invalid relay credentials');
  const protectedSecret = await vault('Protect', config.secret);
  writeFileSync(file + '.tmp', JSON.stringify({ url: config.url, protectedSecret, vault: 'windows-current-user' }), { mode: 0o600 }); renameSync(file + '.tmp', file);
  return { url: config.url, secret: config.secret };
}
