import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { revision, parseChoices, readableScreen } from './screen.mjs';
import { bridge, findAgent } from './native.mjs';

export class SessionStore {
  constructor({ stateFile, native = bridge, locate = findAgent, storage, privacy = { saveHistory: true } } = {}) {
    this.stateFile = stateFile; this.native = native; this.locate = locate;
    this.storage = storage; this.privacy = privacy;
    this.sessions = new Map(); this.locks = new Map(); this.onChange = () => {};
    if (stateFile && existsSync(stateFile)) {
      const saved = storage ? storage.read(stateFile) : JSON.parse(readFileSync(stateFile, 'utf8'));
      for (const s of saved.sessions || []) this.sessions.set(s.id, { ...s, inputReceipts:(s.inputReceipts||[]).map(item=>item.status==='processing'?{...item,status:'unknown'}:item), choices: s.inputPending ? [] : parseChoices(s.screen || ''), online: false, error: '재연결 확인 중' });
    }
  }
  save() {
    if (this.stateFile) {
      const sessions = [...this.sessions.values()].map(s => this.privacy.saveHistory ? s : { ...s, screen: '', revision: '', choices: [], messages: [], inputPending: false });
      if (this.storage) this.storage.write(this.stateFile, { sessions });
      else { writeFileSync(this.stateFile + '.tmp', JSON.stringify({ sessions }), { mode: 0o600 }); renameSync(this.stateFile + '.tmp', this.stateFile); }
    }
    this.onChange();
  }
  public(s) { const { identity, inputReceipts, ...view } = s; return view; }
  receipt(id, requestId) {
    const stored=(this.get(id).inputReceipts||[]).find(item=>item.id===requestId);
    if (!stored) return {id:requestId,status:'unknown'};
    const {fingerprint,...receipt}=stored; return {...receipt};
  }
  async acknowledgeReceipt(id, body, {authorize=()=>{}}={}) {
    return this.serial(id,async()=>{
      authorize();
      const s=this.get(id); let receipt=(s.inputReceipts||[]).find(item=>item.id===body.requestId);
      if (body.confirmed!==true || typeof body.requestId!=='string' || !/^[a-f0-9-]{36}$/i.test(body.requestId)) throw new Error('확인할 전송 기록이 없습니다.');
      const snap=await this.native({op:'snapshot',pid:s.pid,identity:s.identity});
      authorize();
      if (body.revision!==revision(snap.text)) throw new Error('STALE_SCREEN: 최신 화면을 확인한 뒤 다시 진행하세요.');
      if (!receipt) { receipt={id:body.requestId,status:'unknown',at:new Date().toISOString()}; s.inputReceipts=[...(s.inputReceipts||[]),receipt].slice(-128); }
      this.update(s,snap.text); s.inputPending=false; s.choices=parseChoices(s.screen); receipt.acknowledgedAt=new Date().toISOString(); this.save();
      return this.public(s);
    });
  }
  list() { return [...this.sessions.values()].map(s => this.public(s)); }
  get(id) { const s = this.sessions.get(id); if (!s) throw new Error('연결한 대화방이 없습니다.'); return s; }
  async serial(id, work) {
    const previous = this.locks.get(id) || Promise.resolve();
    const current = previous.catch(() => {}).then(work);
    this.locks.set(id, current);
    try { return await current; } finally { if (this.locks.get(id) === current) this.locks.delete(id); }
  }
  async discover() {
    const processes = await this.native({ op: 'list' });
    const results = [];
    // Probe silently: no console contents are returned from discovery.
    for (const p of processes) {
      if (p.interactive === false) { results.push({ ...p, available: false, preview: '백그라운드 프로세스입니다. 대화형 터미널을 선택하세요.' }); continue; }
      try {
        const snapshot = await this.native({ op: 'snapshot', pid: p.pid, identity: p.identity });
        results.push({ ...p, available: true, preview: readableScreen(snapshot.text).slice(0, 300) });
      } catch { results.push({ ...p, available: false, preview: '대화형 콘솔 없음 또는 접근 권한 부족' }); }
    }
    return results;
  }
  async attach({ pid, identity, name }) {
    const targets = await this.native({ op: 'list' });
    const p = targets.find(p => p.pid === pid && p.identity === identity);
    if (!p) throw new Error('프로세스가 종료되거나 바뀌었습니다. 목록을 새로고침하세요.');
    if (p.interactive === false) throw new Error('백그라운드 프로세스에는 입력할 수 없습니다. 대화형 터미널을 선택하세요.');
    return this.register(p, name, 'attached');
  }
  async launch({ agent, cwd, name }) {
    if (!['codex', 'claude'].includes(agent)) throw new Error('지원하지 않는 에이전트입니다.');
    if (typeof cwd !== 'string' || !isAbsolute(cwd) || !existsSync(cwd)) throw new Error('프로젝트의 실제 절대 경로를 입력하세요.');
    const executable = this.locate(agent);
    if (!executable) throw new Error(`${agent} 실행 파일을 찾지 못했습니다. README의 실행 파일 설정을 확인하세요.`);
    if (this.sessions.size >= 12) throw new Error('대화방은 최대 12개까지 연결할 수 있습니다.');
    const p = await this.native({ op: 'launch', executable, cwd });
    try {
      // Wait only for the new console to become readable; do not auto-accept any prompts.
      let lastError;
      for (let i = 0; i < 15; i++) {
        try { return await this.register({ ...p, agent }, name || basename(cwd), 'launched', cwd); }
        catch (error) { lastError = error; await new Promise(r => setTimeout(r, 200)); }
      }
      throw lastError;
    } catch (error) { throw new Error(`프로세스 ${p.pid}는 시작됐지만 연결하지 못했습니다. 실행 중 목록에서 다시 연결하세요. ${error.message}`); }
  }
  async register(p, name, mode, cwd = '') {
    const existing = [...this.sessions.values()].find(s => s.pid === p.pid && s.identity === p.identity);
    if (existing) return this.public(existing);
    if (this.sessions.size >= 12) throw new Error('대화방은 최대 12개까지 연결할 수 있습니다.');
    const snapshot = await this.native({ op: 'snapshot', pid: p.pid, identity: p.identity });
    const s = { id: randomUUID(), pid: p.pid, identity: p.identity, agent: p.agent, name: String(name || `${p.agent} · ${p.pid}`).slice(0, 60), cwd, mode, online: true, error: '', screen: '', revision: '', choices: [], messages: [], createdAt: new Date().toISOString() };
    this.update(s, snapshot.text); this.sessions.set(s.id, s); this.save(); return this.public(s);
  }
  update(s, text) {
    const next = revision(text); const changed = next !== s.revision;
    s.online = true; s.error = '';
    if (!changed) return false;
    s.screen = text; s.revision = next; s.choices = parseChoices(text); s.inputPending = false; s.updatedAt = new Date().toISOString();
    const readable = readableScreen(text);
    const last = s.messages.at(-1);
    if (last?.role === 'agent') { last.text = readable; last.at = s.updatedAt; }
    else s.messages.push({ id: randomUUID(), role: 'agent', text: readable, at: s.updatedAt });
    s.messages = s.messages.slice(-100); return true;
  }
  async refresh(id) {
    return this.serial(id, async () => {
      const s = this.get(id); const wasOnline = s.online;
      try {
        const snap = await this.native({ op: 'snapshot', pid: s.pid, identity: s.identity });
        if (this.update(s, snap.text) || !wasOnline) this.save();
      } catch (error) { if (s.online || s.error !== error.message) { s.online = false; s.error = error.message; this.save(); } }
      return this.public(s);
    });
  }
  async input(id, body, {authorize=()=>{}}={}) {
    return this.serial(id, async () => {
      authorize();
      const s = this.get(id);
      const requestId=body.requestId;
      if (requestId!==undefined && (typeof requestId!=='string' || !/^[a-f0-9-]{36}$/i.test(requestId))) throw new Error('전송 식별자를 확인하세요.');
      const fingerprint=revision(JSON.stringify([body.type,body.revision,body.text,body.number,body.key]));
      const previous=requestId && (s.inputReceipts||[]).find(item=>item.id===requestId);
      if (previous) {
        if (previous.fingerprint!==fingerprint) throw Object.assign(new Error('같은 전송 번호로 다른 입력을 보낼 수 없습니다.'),{status:409,code:'INPUT_ID_CONFLICT'});
        if (previous.status==='delivered') return {...this.public(s),receipt:this.receipt(id,requestId)};
        throw Object.assign(new Error('이 입력의 도착 여부를 먼저 확인하세요.'),{status:409,code:'INPUT_UNCERTAIN'});
      }
      if (!s.online) throw new Error('연결이 끊겼습니다. 다시 연결한 뒤 전송하세요.');
      if (s.inputPending && body.type !== 'key') throw new Error('이전 입력을 전달했습니다. 터미널 화면이 바뀔 때까지 기다려주세요.');
      if (body.revision !== s.revision) throw new Error('STALE_SCREEN: 화면이 바뀌었습니다. 최신 내용을 확인하고 다시 눌러주세요.');
      const request = { pid: s.pid, identity: s.identity, expectedScreen: s.screen };
      let label;
      if (body.type === 'message') {
        if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 8000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body.text)) throw new Error('보낼 메시지를 확인하세요. 최대 8,000자입니다.');
        Object.assign(request, { op: 'write', text: body.text }); label = body.text;
      } else if (body.type === 'choice') {
        const index = s.choices.findIndex(c => c.number === body.number);
        const selected = s.choices.findIndex(c => c.selected);
        if (index < 0 || selected < 0) throw new Error('현재 화면에 해당 선택지가 없습니다.');
        Object.assign(request, { op: 'choice', delta: index - selected }); label = s.choices[index].label;
      } else if (body.type === 'key' && ['enter', 'escape', 'up', 'down', 'tab', 'interrupt'].includes(body.key)) {
        Object.assign(request, { op: 'key', key: body.key }); label = { enter: '선택 확정', escape: '취소 (Esc)', up: '↑', down: '↓', tab: 'Tab', interrupt: '작업 중단 요청 (Ctrl+C)' }[body.key];
      } else throw new Error('지원하지 않는 입력입니다.');
      const receipt=requestId ? {id:requestId,fingerprint,status:'processing',at:new Date().toISOString()} : null;
      if (receipt) { s.inputReceipts=[...(s.inputReceipts||[]),receipt].slice(-128); this.save(); }
      try { authorize(); await this.native(request); }
      catch(error) {
        if (receipt) { receipt.status=error.status===403 || error.message.includes('STALE_SCREEN')?'rejected':'unknown'; if (receipt.status==='unknown') s.inputPending=true; this.save(); }
        if (receipt?.status==='unknown') throw Object.assign(error,{status:409,code:'INPUT_UNCERTAIN'});
        throw error;
      }
      if (receipt) receipt.status='delivered';
      if (body.type !== 'key') { s.inputPending = true; s.choices = []; }
      s.messages.push({ id: randomUUID(), role: 'user', text: label, at: new Date().toISOString() });
      s.messages = s.messages.slice(-100); this.save(); return {...this.public(s),...(receipt?{receipt:this.receipt(id,requestId)}:{})};
    });
  }
  async detach(id) { return this.serial(id, () => { this.get(id); this.sessions.delete(id); this.save(); }); }
  clearHistory() { for (const s of this.sessions.values()) s.messages = []; const enabled = this.privacy.saveHistory; this.privacy.saveHistory = false; this.save(); this.privacy.saveHistory = enabled; }
}
