// Standard Web Crypto primitives; no cryptographic algorithms are implemented here.
const subtle = globalThis.crypto.subtle, encoder = new TextEncoder(), decoder = new TextDecoder();
export const encode = bytes => { let raw = ''; for (const byte of new Uint8Array(bytes)) raw += String.fromCharCode(byte); return btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); };
export const decode = text => { if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('Invalid encoding'); return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0)); };
export async function newIdentity(extractable = false) { const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, extractable, ['deriveBits']); return { privateKey: pair.privateKey, publicKey: encode(await subtle.exportKey('spki', pair.publicKey)) }; }
export async function restoreIdentity(pkcs8, publicKey) { return { privateKey: await subtle.importKey('pkcs8', decode(pkcs8), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']), publicKey }; }
export async function exportIdentity(identity) { return { pkcs8: encode(await subtle.exportKey('pkcs8', identity.privateKey)), publicKey: identity.publicKey }; }
export async function channelKeys(identity, peer, role) {
  if (peer.length > 200) throw new Error('Invalid peer key');
  const publicKey = await subtle.importKey('spki', decode(peer), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: publicKey }, identity.privateKey, 256);
  const material = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  const derive = direction => subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('pocket-channel-v1'), info: encoder.encode(direction) }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const request = await derive('phone-to-notebook'), response = await derive('notebook-to-phone');
  return role === 'phone' ? { send: request, receive: response } : { send: response, receive: request };
}
export async function seal(key, value) { const nonce = crypto.getRandomValues(new Uint8Array(12)); const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: encoder.encode('pocket-channel-v1') }, key, encoder.encode(JSON.stringify(value))); return { nonce: encode(nonce), ciphertext: encode(ciphertext) }; }
export async function unseal(key, packet) { const nonce = decode(packet.nonce); if (nonce.length !== 12 || typeof packet.ciphertext !== 'string' || packet.ciphertext.length > 5000000) throw new Error('Invalid encrypted packet'); const bytes = await subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: encoder.encode('pocket-channel-v1') }, key, decode(packet.ciphertext)); return JSON.parse(decoder.decode(bytes)); }
