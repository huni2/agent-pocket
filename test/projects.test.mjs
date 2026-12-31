import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccessControl } from '../src/access.mjs';
import { listProjects, createProject } from '../src/projects.mjs';
import { verificationCredentials } from '../src/verification-provider.mjs';
test('phone folder browser and creation stay within explicitly granted roots, including junction escapes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pocket-projects-'));
  try {
    const root = join(dir, 'projects'), sibling = join(dir, 'projects-private'); mkdirSync(root); mkdirSync(sibling);
    const access = new AccessControl({ file: join(dir, 'auth.json'), origin: 'https://phone.example.com', credentials: verificationCredentials() });
    const claim = await access.claim(access.issueTicket().ticket, 'phone');
    assert.ok(access.pendingStatus(claim.pendingToken).options.challenge);
    await access.finishRegistration(claim.pendingToken, { id: 'project-credential', fixture: true, challenge: claim.options.challenge });
    access.decide(claim.id, true, { role: 'controller', canLaunch: true, projects: [root] });
    const device = access.device(access.pendingStatus(claim.pendingToken).sessionToken);
    assert.equal(listProjects(access, device, root).canCreate, false);
    assert.throws(() => createProject(access, device, root, 'new-project'));
    access.setPolicy(device.id, { role: 'controller', canLaunch: true, projects: [root], allowSubfolders: true });
    const created = createProject(access, device, root, '한글-project'); assert.equal(created.name, '한글-project');
    assert.equal(listProjects(access, device, root).directories.length, 1);
    assert.equal(access.allowLaunch(device, created.cwd), created.cwd);
    assert.throws(() => createProject(access, device, root, '../escape'));
    assert.throws(() => createProject(access, device, root, 'CON'));
    assert.throws(() => createProject(access, device, root, '한글-project'), /이미/);
    assert.throws(() => listProjects(access, device, sibling));
    symlinkSync(sibling, join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => createProject(access, device, join(root, 'escape'), 'nope'));
    assert.ok(!listProjects(access, device, root).directories.some(x => x.name === 'escape'));
    const reloaded = new AccessControl({ file: join(dir, 'auth.json'), origin: 'https://phone.example.com', credentials: verificationCredentials() });
    const login = await reloaded.loginOptions(); const token = await reloaded.login(login.id, { id: 'project-credential', fixture: true, challenge: login.options.challenge });
    assert.equal(reloaded.device(token).id, device.id); assert.equal(reloaded.devices.length, 1);
    reloaded.setPolicy(device.id, { role: 'viewer', canLaunch: true, projects: [root], allowSubfolders: true });
    assert.throws(() => listProjects(reloaded, reloaded.device(token), root));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
