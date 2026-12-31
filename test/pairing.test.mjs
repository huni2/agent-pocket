import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pairingUrl, writePairingQr } from '../src/pairing-qr.mjs';
import { takePairingTicket } from '../public/pairing.js';
const ticket = 'a'.repeat(43);

test('QR pairs by fragment and clears the credential before an HTTP request can use it', () => {
  const link = new URL(pairingUrl('https://phone.example.com', ticket));
  assert.equal(link.search, ''); assert.equal(link.pathname, '/');
  let clean;
  assert.equal(takePairingTicket(link, value => { clean = value; }), ticket);
  assert.equal(clean, '/');
});
test('invalid pairing fragments are removed; unrelated navigation is preserved', () => {
  let cleaned = false;
  assert.equal(takePairingTicket(new URL('https://phone.example.com/#pair=malformed'), () => { cleaned = true; }), null);
  assert.equal(cleaned, true);
  assert.equal(takePairingTicket(new URL('https://phone.example.com/#room=hello'), () => assert.fail('Unrelated fragment must be preserved')), null);
  assert.throws(() => pairingUrl('http://phone.example.com', '1234ABCDEF567890'), /Invalid/);
  assert.throws(() => pairingUrl('https://phone.example.com/?pair=unsafe', '1234ABCDEF567890'), /Invalid/);
});
test('local QR page generates a real PNG with an offline image reference', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pocket-qr-test-'));
  try {
    const result = await writePairingQr({ origin: 'https://phone.example.com', code: ticket, directory: dir });
    const png = readFileSync(result.imagePath);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(png.length > 1000);
    const html = readFileSync(result.htmlPath, 'utf8');
    assert.ok(html.includes('src="connect.png"')); assert.ok(!html.includes('<script'));
    assert.ok(!html.includes('api.qrserver') && !html.includes('chart.googleapis'));
  } finally { rmSync(dir, { recursive: true }); }
});
