import QRCode from 'qrcode';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export function pairingUrl(origin, code, notebookKey, relayOrigin) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('Invalid pairing link');
  url.hash = new URLSearchParams({ enroll: code, ...(notebookKey ? { key: notebookKey } : {}), ...(relayOrigin && relayOrigin !== url.origin ? { relay: relayOrigin } : {}) }).toString();
  return url.toString();
}
export async function writePairingQr({ origin, code, directory }) {
  mkdirSync(directory, { recursive: true });
  const url = pairingUrl(origin, code), imagePath = join(directory, 'connect.png'), htmlPath = join(directory, 'connect.html');
  await QRCode.toFile(imagePath, url, { type: 'png', width: 720, margin: 4, errorCorrectionLevel: 'M' });
  const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const backup = code.match(/.{1,4}/g).join('-');
  writeFileSync(htmlPath, `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>포켓 · QR 연결</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f5ef;color:#252d27;font:16px/1.7 system-ui,'Malgun Gothic',sans-serif}main{text-align:center;width:min(90vw,440px);padding:32px 24px;background:white;border:1px solid #e4e8db;border-radius:24px;box-shadow:0 15px 60px #2532200a}small{letter-spacing:3px;color:#8b957e;font-size:10px}h1{font-size:26px;line-height:1.5;margin:12px 0}p{font-size:13px;color:#818c74}img{display:block;width:min(100%,360px);height:auto;margin:0 auto}code{font:14px Consolas,monospace;letter-spacing:1px}a{color:#39734c;font-size:12px;overflow-wrap:anywhere}footer{border-top:1px solid #eef0e7;margin-top:24px;padding-top:18px;font-size:11px;color:#9aa38c}</style><main><small>AGENT POCKET</small><h1>스캔하면 바로 연결돼요.</h1><p>휴대폰 카메라로 QR을 스캔하고<br>표시되는 링크를 열어주세요.</p><img src="connect.png" alt="휴대폰 자동 연결 QR 코드" width="360" height="360"><p>주소와 연결 코드는 자동으로 입력됩니다.</p><code>${escape(backup)}</code><p><a href="${escape(origin)}">${escape(origin)}</a></p><footer>이 QR은 내 노트북에 연결하는 코드입니다.<br>연결할 휴대폰으로 스캔하세요.</footer></main></html>`, 'utf8');
  return { url, imagePath, htmlPath };
}
