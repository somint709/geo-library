/* 지리 자료실 — GitHub 버전에서 브라우저에 저장한 그림·원본을 _blob/<id> 주소로 내어 주는 서비스 워커 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
let dbp = null;
function idb() {
  return (dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('geo-local', 1);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs'); if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs'); };
    r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; ok(d); };
    r.onerror = () => { dbp = null; no(r.error); };
  }));
}
async function getBlob(id) {
  const d = await idb();
  return new Promise((ok, no) => { const t = d.transaction('blobs', 'readonly'); const q = t.objectStore('blobs').get(id); q.onsuccess = () => ok(q.result || null); q.onerror = () => no(q.error); });
}
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== self.location.origin) return;
  const m = u.pathname.match(/\/_blob\/([A-Za-z0-9_-]+)$/);
  if (!m) return;
  e.respondWith(getBlob(m[1]).then((b) => (b ? new Response(b, { headers: { 'Content-Type': b.type || 'application/octet-stream', 'Cache-Control': 'no-store' } }) : new Response('', { status: 404 }))).catch(() => new Response('', { status: 500 })));
});
