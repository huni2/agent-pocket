import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, basename } from 'node:path';
import { vault } from './windows-vault.mjs';
export async function protectedMaterial(directory, name, create) {
  const file = join(directory, name + '.protected.json');
  if (existsSync(file)) { const envelope = JSON.parse(readFileSync(file, 'utf8')); return JSON.parse(await vault('Unprotect', envelope.protectedData)); }
  const value = await create(), protectedData = await vault('Protect', JSON.stringify(value));
  writeFileSync(file + '.tmp', JSON.stringify({ format: 'windows-dpapi-current-user', protectedData }), { mode: 0o600 }); renameSync(file + '.tmp', file); return value;
}
export async function loadProtectedStore(directory) { const value = await protectedMaterial(directory, 'storage-key', () => ({ key: randomBytes(32).toString('base64') })); return new ProtectedStore(Buffer.from(value.key, 'base64')); }
export class ProtectedStore {
  constructor(key) { if (key.length !== 32) throw new Error('Invalid storage key'); this.key = key; this.encrypted = true; }
  read(file) {
    const value = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (value.format !== 'pocket-protected-v1') { this.write(file, value); return value; }
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(value.iv, 'base64')); decipher.setAAD(Buffer.from(basename(file))); decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.ciphertext, 'base64')), decipher.final()]).toString('utf8'));
  }
  write(file, value) { const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv); cipher.setAAD(Buffer.from(basename(file))); const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]); const envelope = { format: 'pocket-protected-v1', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') }; writeFileSync(file + '.tmp', JSON.stringify(envelope), { mode: 0o600 }); renameSync(file + '.tmp', file); }
}
