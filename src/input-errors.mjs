import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
export function inputFailure(error) {
  const raw = String(error?.message || 'Unknown input error');
  if(error?.code==='CLIENT_UPDATE_REQUIRED')return{code:'CLIENT_UPDATE_REQUIRED',status:428,message:raw};
  if (error?.code==='INPUT_UNCERTAIN') return {code:'INPUT_UNCERTAIN',status:409,message:'입력의 도착 여부가 불명확합니다. 중복 전송하지 말고 전송 기록과 실제 화면을 확인하세요.'};
  if (error?.code==='INPUT_ID_CONFLICT') return {code:'INPUT_ID_CONFLICT',status:409,message:'전송 번호가 충돌했습니다. 기존 입력의 결과를 먼저 확인하세요.'};
  if (raw.includes('STALE_SCREEN')) return { code: 'SCREEN_CHANGED', status: 409, message: '터미널 화면이 바뀌어 전송하지 않았어요. 최신 화면을 확인하고 다시 보내 주세요.' };
  if (error?.status === 403) return { code: 'INPUT_PERMISSION', status: 403, message: '이 작업의 제어 권한이 없어요. 노트북에서 공유할 작업과 제어 권한을 확인해 주세요.' };
  if (/Windows 5\b|access.*denied|액세스.*거부/i.test(raw)) return { code: 'CONSOLE_ACCESS', status: 400, message: '기존 터미널의 입력 권한에 접근하지 못했어요. 노트북에서 관리자 권한 실행 여부를 확인해 주세요.' };
  if (/이전 입력/.test(raw)) return { code: 'INPUT_PENDING', status: 409, message: raw };
  if (/응답 시간/.test(raw)) return { code: 'CONSOLE_TIMEOUT', status: 504, message: '터미널 입력 확인 시간이 초과됐어요. 중복 전송하지 말고 노트북의 도착 여부를 확인해 주세요.' };
  return { code: 'INPUT_FAILED', status: error?.status || 400, message: raw };
}
export class InputErrors {
  constructor(file, storage) { this.file = file; this.storage = storage; this.items = []; if (file && existsSync(file)) { if (storage) this.items = storage.read(file).slice(-20); else { try { this.items = JSON.parse(readFileSync(file, 'utf8')).slice(-20); } catch {} } } }
  record(error, session) {
    const info = inputFailure(error), entry = { id: randomUUID().slice(0, 8), at: new Date().toISOString(), code: info.code, message: info.message.slice(0, 400), detail: String(error?.message || '').slice(0, 400), sessionId: session?.id || '', agent: session?.agent || '', mode: session?.mode || '' };
    this.items = [...this.items, entry].slice(-20);
    if (this.file) { if (this.storage) this.storage.write(this.file, this.items); else { writeFileSync(this.file + '.tmp', JSON.stringify(this.items), { mode: 0o600 }); renameSync(this.file + '.tmp', this.file); } }
    return { ...info, reference: entry.id };
  }
}
