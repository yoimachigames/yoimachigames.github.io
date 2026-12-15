/* common.js — 無音カメラ／きれいPDF 共通：カメラ・保存・共有・ダイアログ */
'use strict';
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICON = name => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;

/* ---------- 保存（IndexedDB。使えないときはメモリだけ） ---------- */
const DB = (() => {
  const mem = { photos: new Map(), thumbs: new Map(), pages: new Map(), kv: new Map() };
  let dbp = null, memOnly = false;
  function open() {
    if (memOnly) return Promise.resolve(null);
    if (dbp) return dbp;
    dbp = new Promise(res => {
      let done = false;
      const fin = v => { if (!done) { done = true; if (!v) memOnly = true; res(v); } };
      setTimeout(() => fin(null), 4000);
      let r;
      try { r = indexedDB.open('muon-camera', 1); } catch (e) { fin(null); return; }
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const s of ['photos', 'thumbs', 'pages']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      r.onsuccess = () => { const db = r.result; db.onversionchange = () => db.close(); fin(db); };
      r.onerror = () => fin(null);
    });
    return dbp;
  }
  const wrap = rq => new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
  async function tx(store, mode, fn) {
    const db = await open();
    if (!db) return fn(null);
    return new Promise((res, rej) => {
      let t;
      try { t = db.transaction(store, mode); } catch (e) { rej(e); return; }
      let out;
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('abort'));
      Promise.resolve(fn(t.objectStore(store))).then(v => { out = v; }, e => { try { t.abort(); } catch (_) {} rej(e); });
    });
  }
  return {
    get memOnly() { return memOnly; },
    ready: () => open().then(() => !memOnly),
    put: (store, v, key) => tx(store, 'readwrite', s => {
      if (!s) { mem[store].set(key !== undefined ? key : v.id, v); return; }
      return wrap(key !== undefined ? s.put(v, key) : s.put(v));
    }),
    get: (store, key) => tx(store, 'readonly', s => s ? wrap(s.get(key)) : mem[store].get(key)),
    del: (store, key) => tx(store, 'readwrite', s => { if (!s) { mem[store].delete(key); return; } return wrap(s.delete(key)); }),
    all: (store) => tx(store, 'readonly', s => s ? wrap(s.getAll()) : Array.from(mem[store].values())),
    keys: (store) => tx(store, 'readonly', s => s ? wrap(s.getAllKeys()) : Array.from(mem[store].keys())),
    clear: (store) => tx(store, 'readwrite', s => { if (!s) { mem[store].clear(); return; } return wrap(s.clear()); })
  };
})();

const KV = {
  get(k, d) { try { const v = localStorage.getItem('muon:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('muon:' + k, JSON.stringify(v)); } catch (e) { } }
};

function requestPersist() {
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { }
}

/* ---------- カメラ（getUserMedia。シャッター音は鳴らない） ---------- */
const Cam = (() => {
  const st = { stream: null, track: null, video: null, facing: 'environment', deviceId: null, devices: [], caps: {}, hw: null, zoom: 1, torch: false, starting: null };
  function supported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext !== false; }
  function stop() {
    if (st.stream) st.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) { } });
    st.stream = null; st.track = null; st.torch = false;
    if (st.video) { try { st.video.srcObject = null; } catch (e) { } }
  }
  function lensKind(label) {
    const l = (label || '').toLowerCase();
    if (/front|前面|facetime|user/.test(l)) return 'front';
    if (/ultra ?wide|超広角/.test(l)) return 'uw';
    if (/telephoto|望遠/.test(l)) return 'tele';
    if (/dual|triple|デュアル|トリプル/.test(l)) return 'multi';
    if (/back|rear|背面|environment/.test(l)) return 'wide';
    return 'other';
  }
  function waitSize(v) {
    return new Promise(res => {
      if (v.videoWidth) return res();
      const t = setTimeout(res, 5000);
      const on = () => { if (v.videoWidth) { clearTimeout(t); v.removeEventListener('loadedmetadata', on); v.removeEventListener('resize', on); res(); } };
      v.addEventListener('loadedmetadata', on); v.addEventListener('resize', on);
    });
  }
  async function start(video, opts) {
    opts = opts || {};
    if (st.starting) { try { await st.starting; } catch (e) { } }
    const run = (async () => {
      stop();
      st.video = video;
      const hi = opts.quality !== 'std';
      const v = { width: { ideal: hi ? 4096 : 1920 }, height: { ideal: hi ? 3072 : 1440 } };
      if (opts.deviceId) v.deviceId = { exact: opts.deviceId };
      else v.facingMode = { ideal: opts.facing || 'environment' };
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: v, audio: false });
      } catch (e) {
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError' || e.name === 'NotFoundError')) throw e;
        const v2 = opts.deviceId ? { deviceId: { exact: opts.deviceId } } : { facingMode: opts.facing || 'environment' };
        stream = await navigator.mediaDevices.getUserMedia({ video: v2, audio: false });
      }
      st.stream = stream;
      st.track = stream.getVideoTracks()[0];
      video.muted = true; video.defaultMuted = true;
      video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
      video.srcObject = stream;
      try { await video.play(); } catch (e) { }
      await waitSize(video);
      let caps = {}, set = {};
      try { caps = st.track.getCapabilities ? st.track.getCapabilities() : {}; } catch (e) { }
      try { set = st.track.getSettings ? st.track.getSettings() : {}; } catch (e) { }
      st.caps = caps;
      st.deviceId = set.deviceId || opts.deviceId || null;
      const lbl = st.track.label || '';
      st.facing = set.facingMode || (lensKind(lbl) === 'front' ? 'user' : (opts.facing || 'environment'));
      st.hw = caps.zoom && caps.zoom.max > caps.zoom.min ? { min: caps.zoom.min, max: Math.min(caps.zoom.max, 15), step: caps.zoom.step || 0.01 } : null;
      st.zoom = st.hw ? (set.zoom || st.hw.min) : 1;
      st.torchOK = !!caps.torch;
      try { st.devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); } catch (e) { st.devices = []; }
      return st;
    })();
    st.starting = run;
    try { return await run; } finally { if (st.starting === run) st.starting = null; }
  }
  // 背面のレンズ一覧（iPhone のラベルで判別できるときだけ）
  function backLenses() {
    const out = {};
    for (const d of st.devices) {
      const k = lensKind(d.label);
      if ((k === 'uw' || k === 'tele' || k === 'wide') && !out[k]) out[k] = d.deviceId;
    }
    return out;
  }
  let zBusy = false, zNext = null;
  async function setZoom(z) {
    if (st.hw) {
      z = clamp(z, st.hw.min, st.hw.max);
      st.zoom = z;
      if (zBusy) { zNext = z; return; }
      zBusy = true;
      try { await st.track.applyConstraints({ advanced: [{ zoom: z }] }); } catch (e) { }
      zBusy = false;
      if (zNext != null) { const n = zNext; zNext = null; setZoom(n); }
    } else {
      st.zoom = clamp(z, 1, 5);
    }
  }
  async function setTorch(on) {
    if (!st.track || !st.torchOK) return false;
    try { await st.track.applyConstraints({ advanced: [{ torch: !!on }] }); st.torch = !!on; return true; } catch (e) { return false; }
  }
  // 今のフレームを切り出す（aspect: 枠の 幅/高さ。null なら全体）
  function grab(opts) {
    opts = opts || {};
    const v = st.video;
    if (!v || !v.videoWidth) return null;
    const vw = v.videoWidth, vh = v.videoHeight;
    let cw = vw, ch = vh;
    if (opts.aspect) { if (cw / ch > opts.aspect) cw = ch * opts.aspect; else ch = cw / opts.aspect; }
    const dz = st.hw ? 1 : st.zoom;
    cw /= dz; ch /= dz;
    const sx = (vw - cw) / 2, sy = (vh - ch) / 2;
    let ow = Math.round(cw), oh = Math.round(ch);
    const ml = opts.maxLong || 0;
    if (ml && Math.max(ow, oh) > ml) { const s = ml / Math.max(ow, oh); ow = Math.round(ow * s); oh = Math.round(oh * s); }
    const c = document.createElement('canvas');
    c.width = ow; c.height = oh;
    const g = c.getContext('2d');
    if (opts.mirror) { g.translate(ow, 0); g.scale(-1, 1); }
    g.drawImage(v, sx, sy, cw, ch, 0, 0, ow, oh);
    return c;
  }
  return { st, supported, start, stop, setZoom, setTorch, grab, backLenses, lensKind };
})();

function camError(e) {
  const n = e && e.name;
  if (!Cam.supported()) return ['このブラウザではカメラを使えません', 'iPhone なら Safari で開いてください。'];
  if (n === 'NotAllowedError' || n === 'SecurityError') return ['カメラが許可されていません', 'iPhone：設定 → アプリ → Safari → カメラ を「確認」か「許可」にして、もう一度ひらいてください。'];
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return ['カメラが見つかりません', '別のアプリがカメラを使っていないか確認してください。'];
  if (n === 'NotReadableError' || n === 'AbortError') return ['カメラを開けませんでした', 'ほかのアプリでカメラを使っていたら閉じて、もう一度試してください。'];
  return ['カメラを開けませんでした', (e && e.message) || '少し待ってからもう一度試してください。'];
}

/* ---------- 画像まわり ---------- */
function toBlob(canvas, type, q) {
  return new Promise((res, rej) => {
    try {
      canvas.toBlob(b => {
        if (b) return res(b);
        try { const d = canvas.toDataURL(type, q); res(dataURLtoBlob(d)); } catch (e) { rej(e); }
      }, type, q);
    } catch (e) { rej(e); }
  });
}
function dataURLtoBlob(d) {
  const [h, b] = d.split(','), m = /data:([^;]+)/.exec(h)[1], s = atob(b), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return new Blob([u], { type: m });
}
function freeCanvas(c) { if (c) { c.width = 0; c.height = 0; } }
function scaledCanvas(src, maxLong) {
  const w = src.naturalWidth || src.videoWidth || src.width, h = src.naturalHeight || src.videoHeight || src.height;
  const s = Math.min(1, maxLong / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
function loadImage(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob), im = new Image();
    im.decoding = 'async';
    im.onload = () => { res(im); setTimeout(() => URL.revokeObjectURL(u), 0); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('画像を読み込めませんでした')); };
    im.src = u;
  });
}

/* ---------- 名前・表示 ---------- */
const pad2 = v => String(v).padStart(2, '0');
function stamp(d) { d = d || new Date(); return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()); }
function fmtBytes(n) { if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(0) + ' KB'; return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB'; }
function fmtDay(t) { const d = new Date(t), now = new Date(); const same = d.toDateString() === now.toDateString(); const y = new Date(now); y.setDate(now.getDate() - 1); if (same) return '今日'; if (d.toDateString() === y.toDateString()) return '昨日'; return (d.getFullYear() !== now.getFullYear() ? d.getFullYear() + '年' : '') + (d.getMonth() + 1) + '月' + d.getDate() + '日'; }
function fmtTime(t) { const d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

/* ---------- 共有・保存 ---------- */
function canShareFiles(files) {
  try { return !!(navigator.canShare && navigator.share && navigator.canShare({ files })); } catch (e) { return false; }
}
function download(file) {
  const a = document.createElement('a'), u = URL.createObjectURL(file);
  a.href = u; a.download = file.name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}
// ファイルを共有シートへ（iPhone：「画像を保存」で写真に、「"ファイル"に保存」でファイルに）。使えなければダウンロード
async function shareOrDownload(files, title) {
  if (canShareFiles(files)) {
    try { await navigator.share({ files, title }); return 'shared'; }
    catch (e) {
      if (e && e.name === 'AbortError') return 'cancel';
      if (e && e.name === 'NotAllowedError') return 'retry';
    }
  }
  files.forEach((f, i) => setTimeout(() => download(f), i * 350));
  return 'downloaded';
}

/* ---------- 画面の部品 ---------- */
let toastTimer = 0;
function toast(msg, action, ms) {
  $$('.toast').forEach(t => t.remove());
  clearTimeout(toastTimer);
  const t = document.createElement('div');
  t.className = 'toast'; t.setAttribute('role', 'status');
  if ($$('.panel').some(p => !p.hidden)) t.classList.add('up');
  const s = document.createElement('span'); s.textContent = msg; t.appendChild(s);
  if (action) {
    const b = document.createElement('button'); b.textContent = action.label;
    b.onclick = () => { t.remove(); action.run(); };
    t.appendChild(b);
  }
  document.body.appendChild(t);
  toastTimer = setTimeout(() => t.remove(), ms || (action ? 5000 : 2200));
}
function ask(msg, okLabel, opts) {
  opts = opts || {};
  return new Promise(res => {
    const d = document.createElement('div');
    d.className = 'dlg';
    d.innerHTML = `<div role="alertdialog" aria-modal="true"><p></p><div class="row"><button class="btn sub" data-v="0">${esc(opts.cancel || 'キャンセル')}</button><button class="btn ${opts.danger ? 'warn' : ''}" data-v="1">${esc(okLabel || 'OK')}</button></div></div>`;
    d.querySelector('p').textContent = msg;
    const end = v => { d.remove(); res(v); };
    d.addEventListener('click', e => { const b = e.target.closest('button'); if (b) end(b.dataset.v === '1'); else if (e.target === d) end(false); });
    document.body.appendChild(d);
    d.querySelector('[data-v="1"]').focus();
  });
}
function sheet(html, onReady) {
  const s = document.createElement('div');
  s.className = 'scrim';
  s.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  const close = () => { s.remove(); };
  s.addEventListener('click', e => { if (e.target === s) close(); });
  document.body.appendChild(s);
  if (onReady) onReady(s.firstElementChild, close);
  return close;
}
function segBind(root, val, on) {
  $$('button', root).forEach(b => {
    b.classList.toggle('on', b.dataset.v === String(val));
    b.onclick = () => { $$('button', root).forEach(x => x.classList.toggle('on', x === b)); on(b.dataset.v); };
  });
}

// 戻る操作（スワイプ・戻るボタン）でパネルを閉じる
const Back = (() => {
  const stack = [];
  window.addEventListener('popstate', () => { const f = stack.pop(); if (f) f(); });
  return {
    push(close) { stack.push(close); try { history.pushState({ p: stack.length }, ''); } catch (e) { } },
    pop() { if (stack.length) { try { history.back(); } catch (e) { const f = stack.pop(); if (f) f(); } } }
  };
})();

function isStandalone() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
function isIOS() { return /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
