import { readdirSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
const fail = message => { throw Object.assign(new Error(message), { status: 403 }); };
export function listProjects(access, device, path) {
  const cwd = access.allowLaunch(device, path);
  const root = device.projects.filter(root => access.withinProject(root, cwd, device.allowSubfolders)).sort((a, b) => b.length - a.length)[0];
  const directories = device.allowSubfolders ? readdirSync(cwd, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.isSymbolicLink()).sort((a, b) => a.name.localeCompare(b.name, 'ko')).slice(0, 200).flatMap(entry => {
    try { const path = access.allowLaunch(device, join(cwd, entry.name)); return [{ name: entry.name, path }]; } catch { return []; }
  }) : [];
  return { cwd, name: basename(cwd) || cwd, root, parent: cwd === root ? null : dirname(cwd), canCreate: Boolean(device.allowSubfolders), directories };
}
export function createProject(access, device, parent, name) {
  if (!device.allowSubfolders) fail('노트북에서 하위 폴더 탐색·생성을 먼저 허용하세요.');
  const cwd = access.allowLaunch(device, parent);
  if (typeof name !== 'string' || !name || name.length > 80 || name !== name.trim() || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || /^\.{1,2}$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) throw Object.assign(new Error('폴더 이름을 확인하세요. 경로 기호나 Windows 예약 이름은 사용할 수 없습니다.'), { status: 400 });
  const target = join(cwd, name);
  try { mkdirSync(target); } catch (error) { throw Object.assign(new Error(error.code === 'EEXIST' ? '같은 이름의 폴더가 이미 있습니다. 목록에서 선택하세요.' : '폴더를 만들지 못했습니다. 노트북 폴더 권한을 확인하세요.'), { status: 400 }); }
  return listProjects(access, device, target);
}
