/* sw.js — オフラインでも開けるように（通信できるときは常に最新を取りに行く） */
const CACHE = 'muon-202612152009';
const CORE = ['./', './index.html', './scan.html', './app.css?v=202612152009', './common.js?v=202612152009', './cam.js?v=202612152009', './scan.js?v=202612152009', './docproc.js?v=202612152009', './pdfwriter.js?v=202612152009', './worker.js?v=202612152009', './icon-cam-180.png', './icon-scan-180.png', './cam.webmanifest', './scan.webmanifest'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('muon-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      const res = await fetch(r, { signal: ctl.signal });
      clearTimeout(t);
      if (res.ok && res.type === 'basic') { const c = await caches.open(CACHE); c.put(r, res.clone()).catch(() => {}); }
      return res;
    } catch (err) {
      const m = (await caches.match(r)) || (await caches.match(r, { ignoreSearch: true }));
      if (m) return m;
      if (r.mode === 'navigate') { const idx = await caches.match('./index.html'); if (idx) return idx; }
      throw err;
    }
  })());
});
