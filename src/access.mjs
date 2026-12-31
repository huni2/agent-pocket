import { randomBytes, randomInt, randomUUID, createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync, realpathSync, statSync } from 'node:fs';
import { relative, isAbsolute, sep } from 'node:path';
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
const hash = value => createHash('sha256').update(String(value)).digest('hex');
const nonce = () => randomBytes(32).toString('base64url');
const fail = (message, status = 403) => { throw Object.assign(new Error(message), { status }); };
const algorithms = [-7, -257];
export class AccessControl {
  constructor({ file, origin, now = Date.now, credentials, storage } = {}) {
    this.file = file; this.origin = origin; this.now = now; this.storage = storage;
    this.credentials = credentials || { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse };
    const old = file && existsSync(file) ? storage ? storage.read(file) : JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : null;
    this.devices = old?.version === 2 ? old.devices || [] : []; this.enabled = old?.version === 2 ? old.enabled !== false : true;
    this.sessions = new Map(); this.pending = new Map(); this.challenges = new Map(); this.ticket = null;
    this.save();
  }
  save() { if (this.file) { const value = { version: 2, enabled: this.enabled, devices: this.devices }; if (this.storage) this.storage.write(this.file, value); else { writeFileSync(this.file + '.tmp', JSON.stringify(value), { mode: 0o600 }); renameSync(this.file + '.tmp', this.file); } } this.onChange?.(); }
  setOrigin(origin) { this.origin = origin; }
  get rpID() { return new URL(this.origin).hostname; }
  cleanup() {
    for (const map of [this.pending, this.sessions, this.challenges]) for (const [key, item] of map) if (item.expiresAt <= this.now()) map.delete(key);
  }
  issueTicket() {
    if (!this.enabled) fail('원격 접속이 차단된 상태입니다.');
    this.cleanup(); const ticket = nonce();
    this.ticket = { hash: hash(ticket), expiresAt: this.now() + 120000 };
    return { ticket, expiresAt: this.ticket.expiresAt };
  }
  async claim(ticket, name, channelId = '') {
    if (!this.enabled) fail('노트북에서 원격 접속을 차단했습니다.');
    this.cleanup();
    if (!this.ticket || this.ticket.expiresAt <= this.now() || hash(ticket) !== this.ticket.hash) fail('QR이 만료되었거나 이미 사용됐습니다. 노트북에서 새 QR을 띄워주세요.', 401);
    this.ticket = null;
    if (this.pending.size >= 12) fail('등록 요청이 많습니다. 잠시 뒤 다시 시도하세요.', 429);
    const pendingToken = nonce(), id = randomUUID(), label = String(name || '내 휴대폰').slice(0, 50);
    const options = await this.credentials.generateRegistrationOptions({ rpName: 'Agent Pocket', rpID: this.rpID, userName: `pocket-${id}`, userDisplayName: label, userID: new Uint8Array(randomBytes(32)), timeout: 60000, attestationType: 'none', supportedAlgorithmIDs: algorithms, authenticatorSelection: { residentKey: 'required', userVerification: 'required' } });
    const pending = { id, label, channelId, tokenHash: hash(pendingToken), challenge: options.challenge, options, code: String(randomInt(100000, 1000000)), status: 'credential', expiresAt: this.now() + 900000 };
    this.pending.set(id, pending);
    return { pendingToken, id, code: pending.code, options };
  }
  pendingFor(token) { this.cleanup(); const p = [...this.pending.values()].find(p => p.tokenHash === hash(token)); if (!p) fail('등록 요청이 만료됐습니다. QR을 다시 스캔하세요.', 401); return p; }
  async finishRegistration(token, response) {
    const p = this.pendingFor(token); if (p.status !== 'credential') fail('이미 처리된 등록 요청입니다.');
    p.status = 'verifying';
    try {
      const result = await this.credentials.verifyRegistrationResponse({ response, expectedChallenge: p.challenge, expectedOrigin: this.origin, expectedRPID: this.rpID, requireUserVerification: true, supportedAlgorithmIDs: algorithms });
      if (!result.verified || !result.registrationInfo?.userVerified) fail('본인 확인을 검증하지 못했습니다.');
      const c = result.registrationInfo.credential;
      if (this.devices.some(d => !d.revokedAt && d.credential.id === c.id)) fail('이미 등록된 패스키입니다. 패스키로 연결하기를 사용하세요.');
      p.credential = { id: c.id, publicKey: Buffer.from(c.publicKey).toString('base64'), counter: c.counter, transports: c.transports || [] };
      p.status = 'pending'; return { code: p.code, status: p.status };
    } catch (error) { p.status = 'rejected'; throw error; }
  }
  decide(id, approve, policy = {}) {
    this.cleanup(); const p = this.pending.get(id);
    if (!p || p.status !== 'pending' || !p.credential) fail('승인할 수 있는 등록 요청이 없습니다.');
    if (!approve) { p.status = 'rejected'; return; }
    if (p.relinkDeviceId) {
      const device = this.devices.find(d => d.id === p.relinkDeviceId && !d.revokedAt); if (!device) fail('등록 기기를 찾지 못했습니다.', 404);
      device.channelId = p.channelId; for (const [key, s] of this.sessions) if (s.deviceId === device.id) this.sessions.delete(key);
      p.deviceId = device.id; p.status = 'approved'; this.save(); return;
    }
    const device = { id: randomUUID(), label: p.label, channelId: p.channelId, credential: p.credential, createdAt: this.now(), role: 'viewer', sessionIds: [], projects: [], canLaunch: false };
    this.devices.push(device); p.deviceId = device.id; p.status = 'approved';
    this.setPolicy(device.id, policy); this.save();
  }
  pendingStatus(token) {
    const p = this.pendingFor(token);
    if (p.status !== 'approved') return { status: p.status, code: p.code, ...(p.status === 'credential' ? { options: p.options } : {}) };
    const device = this.devices.find(d => d.id === p.deviceId && !d.revokedAt); if (!device) fail('기기 등록이 해제됐습니다.', 401);
    if (!p.issuedToken) p.issuedToken = this.issueSession(device.id);
    return { status: 'approved', sessionToken: p.issuedToken };
  }
  issueSession(deviceId) {
    if (!this.enabled) fail('원격 접속이 차단됐습니다.', 401);
    const d = this.devices.find(d => d.id === deviceId && !d.revokedAt); if (!d) fail('기기 등록이 해제됐습니다.', 401);
    const token = nonce(); this.sessions.set(hash(token), { deviceId, expiresAt: this.now() + 3600000 }); return token;
  }
  device(token) { this.cleanup(); if (!this.enabled) return; const s = this.sessions.get(hash(token)); return s && this.devices.find(d => d.id === s.deviceId && !d.revokedAt); }
  logout(token) { this.sessions.delete(hash(token)); for (const [id, p] of this.pending) if (p.issuedToken === token) this.pending.delete(id); }
  async loginOptions(channelId = '') {
    if (!this.enabled) fail('노트북에서 원격 접속을 차단했습니다.');
    this.cleanup(); if (this.challenges.size >= 32) fail('잠시 뒤 다시 시도하세요.', 429);
    const options = await this.credentials.generateAuthenticationOptions({ rpID: this.rpID, userVerification: 'required', timeout: 60000 });
    const id = nonce(); this.challenges.set(id, { channelId, challenge: options.challenge, expiresAt: this.now() + 60000 }); return { id, options };
  }
  async login(id, response, channelId = '') {
    this.cleanup(); const challenge = this.challenges.get(id); this.challenges.delete(id);
    if (!challenge) fail('본인 확인 요청이 만료됐습니다.', 401);
    if (challenge.channelId !== channelId) fail('본인 확인을 요청한 기기와 다릅니다.', 401);
    const device = this.devices.find(d => !d.revokedAt && d.credential.id === response?.id); if (!device) fail('노트북에서 승인되지 않은 인증 수단입니다.', 401);
    const result = await this.credentials.verifyAuthenticationResponse({ response, expectedChallenge: challenge.challenge, expectedOrigin: this.origin, expectedRPID: this.rpID, requireUserVerification: true, credential: { ...device.credential, publicKey: new Uint8Array(Buffer.from(device.credential.publicKey, 'base64')) } });
    if (!result.verified) fail('본인 확인을 검증하지 못했습니다.', 401);
    device.credential.counter = result.authenticationInfo.newCounter; device.lastLoginAt = this.now(); this.save();
    if (channelId && device.channelId !== channelId) {
      this.cleanup(); if (this.pending.size >= 12) fail('연결 승인 요청이 많습니다. 잠시 뒤 다시 시도하세요.', 429);
      const pendingToken = nonce(), id = randomUUID(), code = String(randomInt(100000, 1000000));
      this.pending.set(id, { id, label: device.label + ' · 기기 키 연결 확인', channelId, tokenHash: hash(pendingToken), credential: device.credential, relinkDeviceId: device.id, status: 'pending', code, expiresAt: this.now() + 900000 });
      this.onChange?.(); return { needsApproval: true, pendingToken, id, code };
    }
    return this.issueSession(device.id);
  }
  setPolicy(id, policy) {
    const d = this.devices.find(d => d.id === id && !d.revokedAt); if (!d) fail('등록 기기를 찾지 못했습니다.', 404);
    const projects = [...new Set((policy.projects || []).map(path => this.canonicalProject(path)))];
    d.role = policy.role === 'controller' ? 'controller' : 'viewer';
    d.sessionIds = [...new Set((policy.sessionIds || []).filter(id => typeof id === 'string'))].slice(0, 12);
    d.projects = projects.slice(0, 12); d.canLaunch = d.role === 'controller' && policy.canLaunch === true && projects.length > 0;
    d.allowSubfolders = d.canLaunch && policy.allowSubfolders === true;
    d.policyRevision = randomUUID(); d.policySavedAt = this.now(); this.save();
  }
  acknowledgePolicy(device, revision) {
    if (!revision || revision !== device.policyRevision) fail('변경된 권한을 다시 확인하세요.', 409);
    if (device.policyAppliedRevision !== revision) { device.policyAppliedRevision = revision; device.policyAppliedAt = this.now(); this.save(); }
  }
  canonicalProject(path) { if (typeof path !== 'string' || !path.trim()) fail('허용할 프로젝트 경로를 확인하세요.', 400); let real; try { real = realpathSync.native(path); if (!statSync(real).isDirectory()) throw new Error(); } catch { fail('존재하는 프로젝트 폴더만 허용할 수 있습니다.', 400); } return process.platform === 'win32' ? real.toLowerCase() : real; }
  allow(device, sessionId, write = false) { if (!device || !device.sessionIds.includes(sessionId) || (write && device.role !== 'controller')) fail('노트북에서 허용하지 않은 세션 또는 작업입니다.'); }
  withinProject(root, target, descendants = false) { const path = relative(root, target); return path === '' || (descendants === true && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)); }
  allowLaunch(device, cwd) { const target = this.canonicalProject(cwd); if (!device.canLaunch || device.role !== 'controller' || !device.projects.some(root => this.withinProject(root, target, device.allowSubfolders))) fail('노트북에서 허용한 프로젝트에서만 새 작업을 시작할 수 있습니다.'); return target; }
  addSession(device, id) { device.sessionIds = [...new Set([...device.sessionIds, id])]; this.save(); }
  revoke(id) { const d = this.devices.find(d => d.id === id); if (!d) fail('등록 기기를 찾지 못했습니다.', 404); d.revokedAt = this.now(); for (const [key, s] of this.sessions) if (s.deviceId === id) this.sessions.delete(key); this.save(); }
  setEnabled(value) { this.enabled = value === true; this.sessions.clear(); this.pending.clear(); this.challenges.clear(); this.ticket = null; this.save(); }
  publicState() { this.cleanup(); return { enabled: this.enabled, ticketActive: Boolean(this.ticket && this.ticket.expiresAt > this.now()), pending: [...this.pending.values()].filter(p => p.status === 'pending').map(p => ({ id: p.id, label: p.label, code: p.code, relink: Boolean(p.relinkDeviceId), expiresAt: p.expiresAt })), devices: this.devices.filter(d => !d.revokedAt).map(({ credential, channelId, ...d }) => d) }; }
}
