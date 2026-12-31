import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createPocketServer, reservePocketPort } from './server.mjs';
import { connectRelay } from './relay-client.mjs';
import { verifyRemote } from './verify-remote.mjs';
import { createDesktop } from './desktop.mjs';
import { loadRelayConfig, vault } from './windows-vault.mjs';
import { verificationCredentials } from './verification-provider.mjs';
import { loadProtectedStore } from './protected-store.mjs';
import { loadNotebookIdentity, secureGateway } from './secure-gateway.mjs';
const root = fileURLToPath(new URL('../', import.meta.url)), localDir = join(root, '.local');
const port = Number(process.env.POCKET_PORT || 4317), verify = process.argv.includes('--verify');
let app, relay, desktop, bootstrap, ownsPort=false, stopping = false, origin;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function record(status) { writeFileSync(join(localDir, 'remote-info.json'), JSON.stringify({ url: origin, status, processId: process.pid, instance:app?.instance||null, updatedAt: new Date().toISOString() }, null, 2)); }
async function listen(next) { if(next.server.listening)return;await new Promise((resolve, reject) => { next.server.once('error', reject); next.server.listen(port, '127.0.0.1', resolve); }); }
function openManager(){if(process.env.POCKET_NO_OPEN==='1')return;const viewer=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(root,'scripts','open-qr.ps1')],{windowsHide:true,stdio:'ignore'});viewer.on('error',()=>console.log('Open show-qr.cmd to display the pairing QR.'));}
async function health() {
  let lastError;
  for (let i = 0; i < 50; i++) {
    if (stopping) throw new Error('Stopped');
    try {
      const response = await fetch(origin + '/healthz', { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if ((await response.json()).instance !== app.instance) throw new Error('Unexpected server');
      return;
    } catch (error) { lastError = error; if (i === 0) console.log(`Waiting for relay: ${error.message} ${error.cause?.code || ''}`); await wait(750); }
  }
  throw new Error(`외부 연결을 확인하지 못했습니다: ${lastError?.message} ${lastError?.cause?.code || ''}`);
}
async function stop(code = 0) {
  if (stopping) return; stopping = true; relay?.stop();
  if (desktop) await desktop.close();
  if (app?.server.listening) await app.close();else if(bootstrap?.listening)await new Promise(resolve=>bootstrap.close(resolve));if(ownsPort)record('stopped');process.exitCode = code;
}
async function main() {
  mkdirSync(localDir, { recursive: true });
  bootstrap=await reservePocketPort(port);ownsPort=true;
  const permissions = spawnSync('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File',join(root,'scripts','secure-storage.ps1')], { windowsHide:true, encoding:'utf8' });
  if (permissions.status !== 0) throw new Error('Private storage permissions could not be set.');
  const config = await loadRelayConfig(localDir);
  const url = new URL(config.url);
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password || !/^[a-f0-9]{64}$/.test(config.secret)) throw new Error('Invalid relay configuration');
  origin = url.origin;
  const appOrigin = new URL(process.env.POCKET_APP_ORIGIN || origin).origin;
  const storage = await loadProtectedStore(localDir), identity = await loadNotebookIdentity(localDir);
  const gateway = secureGateway({ identity, port });
  const options = { transport: 'poll', publicOrigin: appOrigin, storage, requireChannel: true };
  if (verify) { options.stateDir = join(localDir, 'verification-' + randomUUID()); options.credentialProvider = verificationCredentials(); }
  app = createPocketServer({...options,httpServer:bootstrap}); await listen(app);
  let lastStatus;
  relay = connectRelay({ origin, secret: config.secret, port, handleRequest: gateway.handle, onStatus(status) { if (stopping) return; if (status !== lastStatus) { console.log('Relay: ' + status); lastStatus = status; } record(status); }, onError(message) { console.error('Relay connection: ' + message); } });
  await health();
  if (verify) {
    console.log('Checking external command round-trip with an isolated test console...');
    await verifyRemote({ app, origin, root, notebookKey: identity.publicKey });
    await app.close(); gateway.clear(); app = createPocketServer({ transport: 'poll', publicOrigin: appOrigin, storage, requireChannel: true }); await listen(app); await health();
  }
  record('ready');
  desktop = await createDesktop({ port: Number(process.env.POCKET_ADMIN_PORT || 4319), app, origin: appOrigin, relayOrigin: origin, notebookKey: identity.publicKey, getConnectionStatus: () => lastStatus });
  writeFileSync(join(localDir, 'desktop-link.json'), JSON.stringify({ protectedLink: await vault('Protect', desktop.url) }), { mode: 0o600 });
  writeFileSync(join(localDir, 'desktop-url.txt'), 'The management link is protected. Open show-qr.cmd.', { mode: 0o600 });
  openManager();
  console.log('\nPHONE URL: ' + origin);
  console.log('Register a phone with the one-time QR in the notebook management window.');
  console.log('No separate phone VPN app is needed. Keep this notebook process running.');
  console.log('Ctrl+C disconnects the phone; Codex and Claude keep running.\n');
}
process.on('SIGINT', () => { void stop(); }); process.on('SIGTERM', () => { void stop(); });
main().catch(async error => {
  if(error.code==='EADDRINUSE'&&!ownsPort){
    try{const saved=JSON.parse(readFileSync(join(localDir,'remote-info.json'),'utf8'));const health=await fetch(`http://127.0.0.1:${port}/healthz`,{signal:AbortSignal.timeout(1500)}).then(r=>r.json());if(health.ok&&health.instance===saved.instance){console.log('포켓이 이미 실행 중입니다. 관리 화면을 엽니다.');openManager();return;}}catch{}
    console.error('포켓이 시작 중이거나 이 포트를 사용 중입니다. 기존 실행 상태를 확인하세요.');process.exitCode=1;return;
  }
  console.error(error.message);await stop(1);
});
