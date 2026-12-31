import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

export const bridgePath = fileURLToPath(new URL('../native/bin/ConsoleBridge.exe', import.meta.url));
export function bridge(request, { executable = bridgePath } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errors = '';
    const timeout = setTimeout(() => { child.kill(); reject(new Error('콘솔 응답 시간이 초과됐습니다.')); }, 10000);
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.stdin.on('error', () => {});
    child.stdout.on('data', data => { output += data; if (output.length > 2_000_000) child.kill(); });
    child.stderr.on('data', data => { if (errors.length < 4000) errors += data; });
    child.on('close', () => {
      clearTimeout(timeout);
      try {
        const message = JSON.parse(output.replace(/^\uFEFF/, ''));
        if (!message.ok) throw new Error(message.error);
        resolve(message.result);
      } catch (error) { reject(new Error(output ? error.message : (errors || '윈도우 콘솔 도우미를 실행하지 못했습니다. 먼저 build:native를 실행하세요.'))); }
    });
    child.stdin.end(JSON.stringify(request) + '\n');
  });
}

export function findAgent(agent) {
  const root = process.env.APPDATA || '';
  const override = process.env[agent === 'codex' ? 'POCKET_CODEX_EXE' : 'POCKET_CLAUDE_EXE'];
  const triple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const pkg = `codex-win32-${process.arch}`;
  const candidates = [override,
    ...(process.env.PATH || '').split(delimiter).map(dir => join(dir, `${agent}.exe`)),
    ...(agent === 'claude' ? [join(root, 'npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe'), join(process.env.USERPROFILE || '', '.local/bin/claude.exe')]
      : [join(root, `npm/node_modules/@openai/codex/node_modules/@openai/${pkg}/vendor/${triple}/bin/codex.exe`), join(root, `npm/node_modules/@openai/codex/vendor/${triple}/bin/codex.exe`)])
  ];
  return candidates.find(p => p && existsSync(p)) || null;
}
