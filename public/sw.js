// Deliberately do not cache conversations, credentials, API calls, or terminal output.
const APP_VERSION = '09cf1081236e8188';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => { await self.clients.claim(); for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage({ type: 'POCKET_VERSION', version: APP_VERSION }); })()));
