/* scan.js — きれいPDF（無音で書類を撮って、きれいな PDF に） */
(() => {
  'use strict';
  const FILTERS = { clean: 'きれい', gray: '白黒', bw: 'くっきり', orig: '元の色' };
  const S = {
    auto: KV.get('scanAuto', true),
    filter: KV.get('scanFilter', 'clean'),
    size: KV.get('pdfSize', 'auto'),
    qual: KV.get('pdfQual', 'std')
  };
  const PROC_LONG = 2800;      // 仕上がりの長辺（最大）
  const PREV_LONG = 1100;      // 画面表示用
  const video = $('#v'), vf = $('#vf');
  let pages = [];              // {id, srcW, srcH, quad, rot, filter, camera, state, prevURL, outW, outH, t}
  let screen = 'cam';
  let camOK = false;

  /* ---------- 裏の作業員（Worker） ---------- */
  function makeWorker() {
    let w = null, seq = 0, broken = false;
    const cbs = new Map();
    function get() {
      if (w || broken) return w;
      try {
        w = new Worker('worker.js?v=202612152009');
        w.onmessage = e => { const c = cbs.get(e.data.id); if (!c) return; cbs.delete(e.data.id); if (e.data.error) c.rej(new Error(e.data.error)); else c.res(e.data.res); };
        w.onerror = () => { broken = true; w = null; cbs.forEach(c => c.rej(new Error('worker'))); cbs.clear(); };
      } catch (e) { broken = true; w = null; }
      return w;
    }
    function local(m) {
      const D = window.DocProc;
      if (m.cmd === 'detect') return D.detect(new Uint8ClampedArray(m.buf), m.w, m.h);
      if (m.cmd === 'refine') return D.refine(new Uint8ClampedArray(m.buf), m.w, m.h, m.quad);
      if (m.cmd === 'process') { const o = D.warp(new Uint8ClampedArray(m.buf), m.w, m.h, m.quad, m.ow, m.oh); D.enhance(o, m.ow, m.oh, m.filter); return { buf: o.buffer, w: m.ow, h: m.oh }; }
    }
    return {
      call(m, tr) {
        const wk = get();
        if (!wk) return Promise.resolve().then(() => local(m));
        return new Promise((res, rej) => { const id = ++seq; cbs.set(id, { res, rej }); wk.postMessage(Object.assign({ id }, m), tr || []); })
          .catch(err => { if (broken) return local(m); throw err; });
      }
    };
  }
  const liveW = makeWorker(), procW = makeWorker();

  /* ---------- 画像 → 画素 ---------- */
  function pixels(src, maxLong) {
    const c = scaledCanvas(src, maxLong);
    const g = c.getContext('2d', { willReadFrequently: true });
    const d = g.getImageData(0, 0, c.width, c.height);
    freeCanvas(c);
    return d;
  }
  // 書類の四隅を探す（小さい画像で見つけて、中くらいの画像で詰める）
  async function findQuad(src, W, H, hint) {
    let q = null, found = false;
    try {
      const sm = pixels(src, 420);
      const r = await liveW.call({ cmd: 'detect', buf: sm.data.buffer, w: sm.width, h: sm.height }, [sm.data.buffer]);
      if (r && r.quad) { const k = W / sm.width; q = r.quad.map(p => [p[0] * k, p[1] * k]); found = true; }
    } catch (e) { }
    if (!q && hint) { q = hint.map(p => [p[0], p[1]]); found = true; }
    if (q) {
      try {
        const md = pixels(src, 1200), k = md.width / W;
        const r = await liveW.call({ cmd: 'refine', buf: md.data.buffer, w: md.width, h: md.height, quad: q.map(p => [p[0] * k, p[1] * k]) }, [md.data.buffer]);
        if (r) q = r.map(p => [p[0] / k, p[1] / k]);
      } catch (e) { }
    }
    if (!q) q = [[0, 0], [W, 0], [W, H], [0, H]];
    return { quad: DocProc.orderQuad(q), found };
  }

  /* ---------- ページの保存 ---------- */
  function saveOrder() { KV.set('scanOrder', pages.map(p => p.id)); }
  async function savePage(p, extra) {
    const rec = Object.assign((await DB.get('pages', p.id)) || { id: p.id }, {
      srcW: p.srcW, srcH: p.srcH, quad: p.quad, rot: p.rot, filter: p.filter, camera: p.camera, t: p.t, outW: p.outW, outH: p.outH, found: p.found
    }, extra || {});
    await DB.put('pages', rec);
  }
  async function addPage(blob, W, H, opts) {
    opts = opts || {};
    const p = { id: uid(), srcW: W, srcH: H, quad: opts.quad || [[0, 0], [W, 0], [W, H], [0, H]], rot: 0, filter: opts.filter || S.filter, camera: !!opts.camera, found: !!opts.found, state: 'busy', prevURL: null, t: Date.now() };
    pages.push(p);
    saveOrder();
    try { await savePage(p, { srcData: await blob.arrayBuffer(), srcType: blob.type || 'image/jpeg' }); }
    catch (e) { toast('保存できませんでした。空き容量を確認してください'); }
    paintStack();
    if (screen === 'edit') renderPages();
    queue(p);
    return p;
  }

  /* ---------- 仕上げ（切り抜き＋補正）。1枚ずつ順番に ---------- */
  let chain = Promise.resolve();
  function queue(p) { p.state = 'busy'; chain = chain.then(() => processPage(p)).catch(() => {}); return chain; }
  async function srcBlob(p) {
    const r = await DB.get('pages', p.id);
    if (!r || !r.srcData) throw new Error('元の画像がありません');
    return new Blob([r.srcData], { type: r.srcType || 'image/jpeg' });
  }
  async function processPage(p) {
    if (!pages.includes(p)) return;
    p.state = 'busy'; paintPage(p);
    let img;
    try {
      img = await loadImage(await srcBlob(p));
      const W = img.naturalWidth, H = img.naturalHeight;
      if (W !== p.srcW || H !== p.srcH) { const kx = W / p.srcW, ky = H / p.srcH; p.quad = p.quad.map(q => [q[0] * kx, q[1] * ky]); p.srcW = W; p.srcH = H; }
      const q = p.quad;
      const os = DocProc.outputSize(q, W, H, { maxLong: PROC_LONG, camera: p.camera, minLong: 900 });
      const xs = q.map(v => v[0]), ys = q.map(v => v[1]);
      const bx0 = Math.max(0, Math.floor(Math.min(...xs)) - 2), by0 = Math.max(0, Math.floor(Math.min(...ys)) - 2);
      const bx1 = Math.min(W, Math.ceil(Math.max(...xs)) + 2), by1 = Math.min(H, Math.ceil(Math.max(...ys)) + 2);
      const bw = Math.max(1, bx1 - bx0), bh = Math.max(1, by1 - by0);
      const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      const qLong = Math.max(d(q[0], q[1]), d(q[3], q[2]), d(q[0], q[3]), d(q[1], q[2]));
      const s = Math.min(1, Math.max(os.w, os.h) * 1.15 / qLong);
      const cw = Math.max(1, Math.round(bw * s)), ch = Math.max(1, Math.round(bh * s));
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, bx0, by0, bw, bh, 0, 0, cw, ch);
      const data = g.getImageData(0, 0, cw, ch);
      freeCanvas(c);
      let q2 = q.map(v => [(v[0] - bx0) * s, (v[1] - by0) * s]);
      if (p.found) q2 = DocProc.insetQuad(q2, 0.004);
      const r = await procW.call({ cmd: 'process', buf: data.data.buffer, w: cw, h: ch, quad: q2, ow: os.w, oh: os.h, filter: p.filter }, [data.data.buffer]);
      // 回転して書き出す
      const tmp = document.createElement('canvas');
      tmp.width = r.w; tmp.height = r.h;
      tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.buf), r.w, r.h), 0, 0);
      let out = tmp;
      if (p.rot) {
        out = document.createElement('canvas');
        const sw = p.rot % 180 !== 0;
        out.width = sw ? r.h : r.w; out.height = sw ? r.w : r.h;
        const og = out.getContext('2d');
        og.translate(out.width / 2, out.height / 2);
        og.rotate(p.rot * Math.PI / 180);
        og.drawImage(tmp, -r.w / 2, -r.h / 2);
        freeCanvas(tmp);
      }
      const full = await toBlob(out, 'image/jpeg', 0.9);
      const pv = scaledCanvas(out, PREV_LONG);
      const prev = await toBlob(pv, 'image/jpeg', 0.82);
      p.outW = out.width; p.outH = out.height;
      freeCanvas(pv); freeCanvas(out);
      if (!pages.includes(p)) return;
      await savePage(p, { outData: await full.arrayBuffer(), prevData: await prev.arrayBuffer() });
      if (p.prevURL) URL.revokeObjectURL(p.prevURL);
      p.prevURL = URL.createObjectURL(prev);
      p.state = 'ok';
    } catch (e) {
      p.state = 'err';
      console.error(e);
      toast('ページを仕上げられませんでした：' + (e.message || e));
    }
    paintPage(p);
    paintStack();
  }
  function allDone() { return new Promise(res => { const check = () => { const c = chain; c.then(() => { if (c === chain) res(); else check(); }); }; check(); }); }

  /* ---------- カメラ ---------- */
  function showMsg(title, text, btns) {
    const m = $('#msg');
    m.hidden = false;
    m.innerHTML = `<div><h2>${esc(title)}</h2><p>${esc(text)}</p><div style="display:grid;gap:10px">${(btns || []).map((b, i) => `<button class="btn ${i ? 'sub' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
    $$('button', m).forEach(b => b.onclick = () => btns[+b.dataset.i].run());
  }
  async function startCam() {
    camOK = false;
    if (!Cam.supported()) {
      const [t, x] = camError(null);
      showMsg(t, x + ' 写真やPDFの取り込みはこのまま使えます。', [{ label: '写真・PDFを取り込む', run: openImport }]);
      return;
    }
    try {
      await Cam.start(video, { facing: 'environment', quality: KV.get('quality', 'max') });
      camOK = true;
      $('#msg').hidden = true;
      $('#ov').setAttribute('viewBox', `0 0 ${video.videoWidth} ${video.videoHeight}`);
      $('#bTorch').hidden = !Cam.st.torchOK;
      setTorchIcon();
      Cam.st.track.addEventListener('ended', () => { camOK = false; if (screen === 'cam') showMsg('カメラが止まりました', 'ほかのアプリがカメラを使った可能性があります。', [{ label: 'もう一度ひらく', run: startCam }]); });
      video.addEventListener('resize', () => $('#ov').setAttribute('viewBox', `0 0 ${video.videoWidth} ${video.videoHeight}`));
    } catch (e) {
      const [t, x] = camError(e);
      showMsg(t, x, [{ label: 'もう一度', run: startCam }, { label: '写真・PDFを取り込む', run: openImport }]);
    }
  }
  function setTorchIcon() {
    const b = $('#bTorch');
    b.classList.toggle('on', Cam.st.torch);
    b.querySelector('use').setAttribute('href', Cam.st.torch ? '#i-bolt' : '#i-bolt-off');
  }
  $('#bTorch').onclick = async () => { await Cam.setTorch(!Cam.st.torch); setTorchIcon(); };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { Cam.stop(); camOK = false; }
    else if (screen === 'cam') startCam();
  });
  document.addEventListener('gesturestart', e => e.preventDefault());

  /* ---------- 書類をリアルタイムで探す ---------- */
  const live = { busy: false, quad: null, miss: 0, hist: [], armed: true, capQuad: null, holdUntil: 0 };
  const liveC = document.createElement('canvas');
  const STABLE_MS = 1100;
  function qdist(a, b) { let m = 0; for (let i = 0; i < 4; i++) m = Math.max(m, Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1])); return m; }
  async function liveTick() {
    if (screen === 'cam' && camOK && !live.busy && video.videoWidth && !document.hidden) {
      live.busy = true;
      try {
        const vw = video.videoWidth, vh = video.videoHeight, s = 360 / Math.max(vw, vh);
        liveC.width = Math.round(vw * s); liveC.height = Math.round(vh * s);
        const g = liveC.getContext('2d', { willReadFrequently: true });
        g.drawImage(video, 0, 0, liveC.width, liveC.height);
        const d = g.getImageData(0, 0, liveC.width, liveC.height);
        const r = await liveW.call({ cmd: 'detect', buf: d.data.buffer, w: d.width, h: d.height }, [d.data.buffer]);
        onLive(r && r.quad ? r.quad.map(p => [p[0] / s, p[1] / s]) : null, vw, vh);
      } catch (e) { }
      live.busy = false;
    }
    setTimeout(liveTick, 70);
  }
  function onLive(q, vw, vh) {
    const diag = Math.hypot(vw, vh), now = performance.now();
    if (q) {
      q = DocProc.orderQuad(q);
      live.miss = 0;
      if (live.quad && qdist(q, live.quad) < 0.08 * diag) q = q.map((p, i) => [live.quad[i][0] * 0.45 + p[0] * 0.55, live.quad[i][1] * 0.45 + p[1] * 0.55]);
      live.quad = q;
      live.hist.push({ t: now, q });
    } else {
      live.miss++;
      if (live.miss > 3) { live.quad = null; live.hist = []; }
    }
    live.hist = live.hist.filter(h => now - h.t < STABLE_MS + 200);
    // 撮ったあと、書類が入れ替わる（いったん外れる・大きく動く）まで自動撮影はしない
    if (!live.armed) {
      if (!live.quad && live.miss > 4) live.armed = true;
      else if (live.quad && live.capQuad && qdist(live.quad, live.capQuad) > 0.14 * diag) live.armed = true;
    }
    let prog = 0, stable = false;
    if (live.quad && live.hist.length >= 4) {
      const span = now - live.hist[0].t;
      const dev = Math.max(...live.hist.map(h => qdist(h.q, live.quad)));
      if (dev < 0.018 * diag) { prog = Math.min(1, span / STABLE_MS); stable = prog >= 1; }
      else live.hist = live.hist.slice(-1);
    }
    drawOverlay(stable);
    // 自動撮影は「書類全体が画面の中にあって、ある程度大きい」ときだけ
    let whole = false;
    if (live.quad) {
      const mx = vw * 0.012, my = vh * 0.012;
      const inside = live.quad.every(p => p[0] > mx && p[0] < vw - mx && p[1] > my && p[1] < vh - my);
      whole = inside && DocProc.polyArea(live.quad) > 0.1 * vw * vh;
    }
    const auto = S.auto && live.armed && whole && now > live.holdUntil;
    $('#ring').style.strokeDashoffset = String(232.5 * (1 - (auto ? prog : 0)));
    const st = $('#status');
    if (now < live.holdUntil) st.textContent = `${live.shotN}ページ目を撮りました`;
    else if (!live.quad) st.textContent = '書類を画面に入れてください';
    else if (!live.armed && S.auto) st.textContent = '次のページをどうぞ';
    else if (S.auto && !whole) st.textContent = '書類全体を画面に入れてください';
    else if (S.auto) st.textContent = prog > 0.15 ? 'そのまま…' : '書類を見つけました';
    else st.textContent = 'シャッターを押してください';
    if (auto && stable && !capturing) { live.armed = false; live.capQuad = live.quad; captureScan(true); }
  }
  function drawOverlay(stable) {
    const poly = $('#poly');
    if (!live.quad) { poly.setAttribute('points', ''); return; }
    poly.setAttribute('points', live.quad.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '));
    poly.classList.toggle('lock', stable);
  }

  /* ---------- 撮影 ---------- */
  let capturing = false;
  async function captureScan(auto) {
    if (!camOK || capturing) return;
    capturing = true;
    try {
      const c = Cam.grab({});
      if (!c) return;
      const b = $('#blink'); b.classList.remove('go'); void b.offsetWidth; b.classList.add('go');
      live.holdUntil = performance.now() + 1400;
      live.shotN = pages.length + 1;
      const W = c.width, H = c.height;
      const hint = live.quad ? live.quad.map(p => [p[0] * W / video.videoWidth, p[1] * H / video.videoHeight]) : null;
      const blob = await toBlob(c, 'image/jpeg', 0.92);
      const fq = await findQuad(c, W, H, hint);
      freeCanvas(c);
      await addPage(blob, W, H, { quad: fq.quad, camera: true, found: fq.found });
      if (!auto) { live.armed = false; live.capQuad = live.quad; }
    } finally { capturing = false; }
  }
  (() => {
    const sh = $('#bShutter');
    sh.addEventListener('pointerdown', e => { e.preventDefault(); sh.classList.add('press'); });
    const end = e => { sh.classList.remove('press'); if (e.type === 'pointerup') captureScan(false); };
    sh.addEventListener('pointerup', end);
    sh.addEventListener('pointercancel', end);
    sh.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); captureScan(false); } });
  })();
  function paintAuto() { const b = $('#bAuto'); b.classList.toggle('on', S.auto); b.setAttribute('aria-pressed', String(S.auto)); b.textContent = S.auto ? '自動撮影 オン' : '自動撮影 オフ'; }
  $('#bAuto').onclick = () => { S.auto = !S.auto; KV.set('scanAuto', S.auto); paintAuto(); };

  function paintStack() {
    const n = pages.length, img = $('#pagesImg'), badge = $('#pagesN');
    badge.hidden = !n; badge.textContent = n;
    const last = [...pages].reverse().find(p => p.prevURL);
    if (last) { img.src = last.prevURL; img.hidden = false; } else { img.hidden = true; img.removeAttribute('src'); }
  }

  /* ---------- 画面の切り替え ---------- */
  function goEdit() {
    if (screen === 'edit') return;
    screen = 'edit';
    Cam.stop(); camOK = false;
    $('#edit').hidden = false;
    $('#eTitle').value = KV.get('scanTitle', '') || defaultTitle();
    segBind($('#allSeg'), allFilter(), v => setAll(v));
    renderPages();
    Back.push(() => { $('#edit').hidden = true; screen = 'cam'; startCam(); });
  }
  function defaultTitle() { const d = new Date(); return 'スキャン_' + stamp(d).slice(0, 13).replace('_', '_'); }
  function allFilter() { const f = pages[0] && pages[0].filter; return pages.every(p => p.filter === f) ? f : ''; }
  $('#bPages').onclick = () => { if (pages.length) goEdit(); else toast('まだページがありません。書類を撮ってください'); };
  $('#eBack').onclick = () => Back.pop();
  $('#eAdd').onclick = () => openAdd();
  $('#eTitle').addEventListener('change', () => KV.set('scanTitle', $('#eTitle').value.trim()));
  $('#eTitle').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  $('#eMore').onclick = async () => {
    if (!pages.length) return;
    if (!(await ask(`今の ${pages.length} ページを消して、新しいスキャンを始めますか？`, '消して始める', { danger: true }))) return;
    await clearAll();
    Back.pop();
  };
  async function clearAll() {
    for (const p of pages) { if (p.prevURL) URL.revokeObjectURL(p.prevURL); try { await DB.del('pages', p.id); } catch (e) { } }
    pages = []; saveOrder(); KV.set('scanTitle', '');
    paintStack();
  }
  function setAll(f) {
    S.filter = f; KV.set('scanFilter', f);
    for (const p of pages) if (p.filter !== f) { p.filter = f; queue(p); }
    renderPages();
  }

  /* ---------- ページ一覧 ---------- */
  function pageHTML(p, i) {
    return `<li class="page" data-id="${esc(p.id)}">
      <div class="pv">${p.prevURL ? `<img src="${p.prevURL}" alt="${i + 1}ページ目">` : '<div style="height:200px"></div>'}<span class="no">${i + 1}</span>${p.state === 'busy' ? '<div class="busy"><div class="spin"></div></div>' : ''}${p.state === 'err' ? '<div class="busy" style="color:#ff6b5b;font-weight:700">仕上げに失敗</div>' : ''}</div>
      <div class="tools">
        <div class="seg">${Object.entries(FILTERS).map(([k, v]) => `<button data-f="${k}" class="${p.filter === k ? 'on' : ''}">${v}</button>`).join('')}</div>
        <div class="row">
          <button class="ib" data-a="crop" aria-label="切り抜きを調整"><svg class="i"><use href="#i-crop"/></svg></button>
          <button class="ib" data-a="rot" aria-label="回転"><svg class="i"><use href="#i-rot"/></svg></button>
          <button class="ib" data-a="up" aria-label="前へ" ${i === 0 ? 'disabled' : ''}><svg class="i"><use href="#i-up"/></svg></button>
          <button class="ib" data-a="dn" aria-label="後ろへ" ${i === pages.length - 1 ? 'disabled' : ''}><svg class="i"><use href="#i-dn"/></svg></button>
          <button class="ib danger" data-a="del" aria-label="削除"><svg class="i"><use href="#i-trash"/></svg></button>
        </div>
      </div></li>`;
  }
  function renderPages() {
    if (screen !== 'edit') return;
    const ol = $('#pages');
    $('#allf').hidden = pages.length < 2;
    segBind($('#allSeg'), allFilter(), v => setAll(v));
    if (!pages.length) { ol.innerHTML = '<li class="empty"><div><b>ページがありません</b>「追加」から撮影するか、写真・PDFを取り込んでください。</div></li>'; }
    else ol.innerHTML = pages.map(pageHTML).join('');
    $('#eMake').disabled = !pages.length;
  }
  function paintPage(p) {
    if (screen !== 'edit') return;
    const li = $(`.page[data-id="${CSS.escape(p.id)}"]`);
    if (!li) return;
    const i = pages.indexOf(p);
    const tmp = document.createElement('div');
    tmp.innerHTML = pageHTML(p, i);
    li.replaceWith(tmp.firstElementChild);
  }
  $('#pages').addEventListener('click', async e => {
    const li = e.target.closest('.page'); if (!li) return;
    const p = pages.find(x => x.id === li.dataset.id); if (!p) return;
    const fb = e.target.closest('[data-f]');
    if (fb) { if (p.filter !== fb.dataset.f) { p.filter = fb.dataset.f; S.filter = p.filter; KV.set('scanFilter', S.filter); queue(p); paintPage(p); segBind($('#allSeg'), allFilter(), v => setAll(v)); } return; }
    const ab = e.target.closest('[data-a]'); if (!ab) return;
    const i = pages.indexOf(p), a = ab.dataset.a;
    if (a === 'rot') { p.rot = (p.rot + 90) % 360; queue(p); paintPage(p); }
    else if (a === 'up' && i > 0) { pages.splice(i, 1); pages.splice(i - 1, 0, p); saveOrder(); renderPages(); }
    else if (a === 'dn' && i < pages.length - 1) { pages.splice(i, 1); pages.splice(i + 1, 0, p); saveOrder(); renderPages(); }
    else if (a === 'del') {
      pages.splice(i, 1); saveOrder(); renderPages(); paintStack();
      let undone = false;
      toast(`${i + 1}ページ目を削除しました`, { label: '元に戻す', run: () => { undone = true; pages.splice(i, 0, p); saveOrder(); renderPages(); paintStack(); } }, 5000);
      setTimeout(async () => { if (!undone && !pages.includes(p)) { if (p.prevURL) URL.revokeObjectURL(p.prevURL); try { await DB.del('pages', p.id); } catch (_) { } } }, 5600);
    }
    else if (a === 'crop') openCrop(p);
  });

  /* ---------- 切り抜きの調整 ---------- */
  const C = { p: null, img: null, quad: null, k: 1, ox: 0, oy: 0, drag: null };
  async function openCrop(p) {
    C.p = p;
    $('#crop').hidden = false;
    Back.push(closeCrop);
    try {
      const im = await loadImage(await srcBlob(p));
      C.img = scaledCanvas(im, 1800);
      C.full = { w: im.naturalWidth, h: im.naturalHeight };
      C.quad = p.quad.map(v => [v[0], v[1]]);
      layoutCrop();
    } catch (e) { toast('画像を開けませんでした'); Back.pop(); }
  }
  function closeCrop() { $('#crop').hidden = true; freeCanvas(C.img); C.img = null; C.p = null; }
  function layoutCrop() {
    if (!C.img) return;
    const st = $('#cStage'), r = st.getBoundingClientRect(), pad = 26;
    const k = Math.min((r.width - pad * 2) / C.full.w, (r.height - pad * 2) / C.full.h);
    C.k = k; C.ox = (r.width - C.full.w * k) / 2; C.oy = (r.height - C.full.h * k) / 2;
    const cv = $('#cImg'), dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(C.full.w * k * dpr); cv.height = Math.round(C.full.h * k * dpr);
    Object.assign(cv.style, { left: C.ox + 'px', top: C.oy + 'px', width: C.full.w * k + 'px', height: C.full.h * k + 'px' });
    cv.getContext('2d').drawImage(C.img, 0, 0, cv.width, cv.height);
    drawCrop();
  }
  window.addEventListener('resize', () => { if (!$('#crop').hidden) layoutCrop(); });
  const toScr = v => [C.ox + v[0] * C.k, C.oy + v[1] * C.k];
  function handles() {
    const q = C.quad, hs = q.map((v, i) => ({ t: 'c', i, p: v }));
    for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; hs.push({ t: 'e', i, p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }); }
    return hs;
  }
  function drawCrop() {
    const svg = $('#cSvg');
    $('#cPoly').setAttribute('points', C.quad.map(v => toScr(v).join(',')).join(' '));
    $$('.h', svg).forEach(n => n.remove());
    for (const h of handles()) {
      const [x, y] = toScr(h.p);
      const el = document.createElementNS('http://www.w3.org/2000/svg', h.t === 'c' ? 'circle' : 'rect');
      if (h.t === 'c') { el.setAttribute('cx', x); el.setAttribute('cy', y); el.setAttribute('r', 13); }
      else { el.setAttribute('x', x - 9); el.setAttribute('y', y - 9); el.setAttribute('width', 18); el.setAttribute('height', 18); el.setAttribute('rx', 9); }
      el.setAttribute('class', 'h' + (h.t === 'e' ? ' e' : '') + (C.drag && C.drag.t === h.t && C.drag.i === h.i ? ' act' : ''));
      svg.appendChild(el);
    }
  }
  function loupe(sx, sy, v) {
    const L = $('#loupe'), lc = $('#lc'), g = lc.getContext('2d');
    L.hidden = false;
    const st = $('#cStage').getBoundingClientRect();
    let lx = sx - 58, ly = sy - 150;
    if (ly < 4) ly = sy + 40;
    lx = clamp(lx, 4, st.width - 120);
    L.style.left = lx + 'px'; L.style.top = ly + 'px';
    const z = 3, sc = C.img.width / C.full.w, size = 232 / z / (C.k * 2) * 2;
    const half = (116 / z) / C.k;
    g.fillStyle = '#000'; g.fillRect(0, 0, 232, 232);
    g.imageSmoothingQuality = 'high';
    g.drawImage(C.img, (v[0] - half) * sc, (v[1] - half) * sc, half * 2 * sc, half * 2 * sc, 0, 0, 232, 232);
    // 拡大鏡の中にも線を
    g.strokeStyle = '#6cc6ff'; g.lineWidth = 2; g.beginPath();
    C.quad.forEach((p, i) => { const x = (p[0] - v[0] + half) / (2 * half) * 232, y = (p[1] - v[1] + half) / (2 * half) * 232; i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.closePath(); g.stroke();
    void size;
  }
  (() => {
    const st = $('#cStage');
    st.addEventListener('pointerdown', e => {
      if (!C.img) return;
      const r = st.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      let best = null, bd = 44;
      for (const h of handles()) { const [hx, hy] = toScr(h.p); const d = Math.hypot(hx - x, hy - y) + (h.t === 'e' ? 6 : 0); if (d < bd) { bd = d; best = h; } }
      if (!best) return;
      e.preventDefault();
      try { st.setPointerCapture(e.pointerId); } catch (_) { }
      const [hx, hy] = toScr(best.p);
      C.drag = { t: best.t, i: best.i, dx: hx - x, dy: hy - y, start: C.quad.map(v => [v[0], v[1]]), sx: x, sy: y };
      drawCrop();
      loupe(hx, hy, best.p);
    });
    st.addEventListener('pointermove', e => {
      if (!C.drag) return;
      const r = st.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const D = C.drag;
      const ix = clamp((x + D.dx - C.ox) / C.k, 0, C.full.w), iy = clamp((y + D.dy - C.oy) / C.k, 0, C.full.h);
      if (D.t === 'c') { C.quad[D.i] = [ix, iy]; loupe(C.ox + ix * C.k, C.oy + iy * C.k, [ix, iy]); }
      else {
        // 辺を法線方向に平行移動
        const a = D.start[D.i], b = D.start[(D.i + 1) % 4];
        const ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey) || 1, nx = -ey / len, ny = ex / len;
        const mvx = (x - D.sx) / C.k, mvy = (y - D.sy) / C.k, t = mvx * nx + mvy * ny;
        const na = [clamp(a[0] + nx * t, 0, C.full.w), clamp(a[1] + ny * t, 0, C.full.h)], nb = [clamp(b[0] + nx * t, 0, C.full.w), clamp(b[1] + ny * t, 0, C.full.h)];
        C.quad[D.i] = na; C.quad[(D.i + 1) % 4] = nb;
        const m = [(na[0] + nb[0]) / 2, (na[1] + nb[1]) / 2];
        loupe(C.ox + m[0] * C.k, C.oy + m[1] * C.k, m);
      }
      drawCrop();
    });
    const up = () => { if (!C.drag) return; C.drag = null; $('#loupe').hidden = true; drawCrop(); };
    st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
  })();
  $('#cCancel').onclick = () => Back.pop();
  $('#cFull').onclick = () => { if (!C.img) return; const { w, h } = C.full; C.quad = [[0, 0], [w, 0], [w, h], [0, h]]; drawCrop(); };
  $('#cAuto').onclick = async () => {
    if (!C.p) return;
    const im = await loadImage(await srcBlob(C.p));
    const r = await findQuad(im, im.naturalWidth, im.naturalHeight, null);
    if (r.found) { C.quad = r.quad; drawCrop(); toast('合わせました'); } else toast('書類のふちが見つかりませんでした。手で合わせてください');
  };
  $('#cRot').onclick = () => { if (!C.p) return; C.p.rot = (C.p.rot + 90) % 360; toast(`仕上がりを ${C.p.rot}° 回転`); };
  $('#cDone').onclick = () => {
    const p = C.p; if (!p) return;
    let q = DocProc.orderQuad(C.quad);
    if (!DocProc.isConvex(q) || DocProc.polyArea(q) < 100) { toast('四角形になっていません。角の位置を確かめてください'); return; }
    p.quad = q; p.found = false;
    queue(p); paintPage(p); savePage(p);
    Back.pop();
  };

  /* ---------- 取り込み ---------- */
  function openAdd() {
    sheet(`<h3>ページを追加</h3><div class="menu">
      <button data-a="cam"><svg class="i"><use href="#i-cam"/></svg><div>カメラで撮る<small>音は鳴りません。自動で切り抜きます</small></div></button>
      <button data-a="img"><svg class="i"><use href="#i-image"/></svg><div>写真から<small>写真アプリから選ぶ（何枚でも）</small></div></button>
      <button data-a="pdf"><svg class="i"><use href="#i-file"/></svg><div>PDFから<small>今あるPDFをきれいに作り直す</small></div></button>
      <button data-a="muon" id="aMuon" hidden><svg class="i"><use href="#i-cam"/></svg><div>無音カメラの写真から<small id="aMuonN"></small></div></button>
    </div>`, (el, close) => {
      DB.all('thumbs').then(a => { if (a && a.length) { $('#aMuon', el).hidden = false; $('#aMuonN', el).textContent = `${a.length}枚から選ぶ`; } }).catch(() => {});
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-a]'); if (!b) return;
        close();
        const a = b.dataset.a;
        if (a === 'cam') { if (screen === 'edit') Back.pop(); }
        else if (a === 'img') $('#fImg').click();
        else if (a === 'pdf') $('#fPdf').click();
        else if (a === 'muon') pickMuon();
      });
    });
  }
  function openImport() {
    sheet(`<h3>取り込む</h3><div class="menu">
      <button data-a="img"><svg class="i"><use href="#i-image"/></svg><div>写真から<small>書類の写真を選ぶと、自動で切り抜いてきれいにします</small></div></button>
      <button data-a="pdf"><svg class="i"><use href="#i-file"/></svg><div>PDFから<small>スキャンしたPDFを、白くくっきり作り直します</small></div></button>
      <button data-a="muon" id="aMuon" hidden><svg class="i"><use href="#i-cam"/></svg><div>無音カメラの写真から<small id="aMuonN"></small></div></button>
    </div>`, (el, close) => {
      DB.all('thumbs').then(a => { if (a && a.length) { $('#aMuon', el).hidden = false; $('#aMuonN', el).textContent = `${a.length}枚から選ぶ`; } }).catch(() => {});
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-a]'); if (!b) return;
        close();
        if (b.dataset.a === 'img') $('#fImg').click(); else if (b.dataset.a === 'pdf') $('#fPdf').click(); else pickMuon();
      });
    });
  }
  $('#bImport').onclick = openImport;

  let importing = false;
  async function importImages(files) {
    if (importing) return; importing = true;
    let n = 0;
    try {
      for (const f of files) {
        toast(`取り込み中… ${++n}/${files.length}`, null, 60000);
        try {
          const im = await loadImage(f);
          const W = im.naturalWidth, H = im.naturalHeight;
          // 向きをそろえた JPEG にしておく（HEIC・PNG なども）
          const c = scaledCanvas(im, 4096);
          const blob = await toBlob(c, 'image/jpeg', 0.92);
          const r = await findQuad(c, c.width, c.height, null);
          const cw = c.width, ch = c.height;
          freeCanvas(c);
          void W; void H;
          await addPage(blob, cw, ch, { quad: r.quad, camera: true, found: r.found });
        } catch (e) { toast(`読み込めない画像がありました（${f.name}）`); await sleep(1200); }
      }
      toast(`${n}枚 取り込みました`);
    } finally { importing = false; }
    goEdit();
  }
  $('#fImg').addEventListener('change', e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) importImages(fs); });

  function loadScript(src) {
    return new Promise((res, rej) => { if (window.pdfjsLib) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('PDF の読み込み部品を取得できませんでした（通信を確認してください）')); document.head.appendChild(s); });
  }
  async function importPDF(file) {
    if (importing) return; importing = true;
    try {
      toast('PDF を開いています…', null, 60000);
      await loadScript('vendor/pdf.min.js');
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
      const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      const n = doc.numPages;
      if (n > 80 && !(await ask(`${n}ページあります。全部取り込みますか？（時間がかかります）`, '取り込む'))) return;
      for (let i = 1; i <= n; i++) {
        toast(`PDF を取り込み中… ${i}/${n}`, null, 60000);
        const page = await doc.getPage(i);
        const v1 = page.getViewport({ scale: 1 });
        const sc = Math.min(2400 / Math.max(v1.width, v1.height), Math.sqrt(11e6 / (v1.width * v1.height)));
        const vp = page.getViewport({ scale: sc });
        const c = document.createElement('canvas');
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: g, viewport: vp }).promise;
        const blob = await toBlob(c, 'image/jpeg', 0.92);
        const W = c.width, H = c.height;
        freeCanvas(c);
        page.cleanup && page.cleanup();
        await addPage(blob, W, H, { camera: false, found: false });
      }
      doc.destroy && doc.destroy();
      toast(`${n}ページ 取り込みました`);
      goEdit();
    } catch (e) {
      toast(/password/i.test(String(e && (e.name + e.message))) ? 'パスワード付きの PDF は開けません' : 'PDF を開けませんでした：' + (e.message || e), null, 4000);
    } finally { importing = false; }
  }
  $('#fPdf').addEventListener('change', e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) importPDF(f); });

  async function importMuon(ids) {
    let n = 0;
    for (const id of ids) {
      const r = await DB.get('photos', id);
      if (!r) continue;
      toast(`取り込み中… ${++n}/${ids.length}`, null, 60000);
      const blob = new Blob([r.data], { type: 'image/jpeg' });
      const im = await loadImage(blob);
      const f = await findQuad(im, im.naturalWidth, im.naturalHeight, null);
      await addPage(blob, im.naturalWidth, im.naturalHeight, { quad: f.quad, camera: true, found: f.found });
    }
    if (n) toast(`${n}枚 取り込みました`);
    goEdit();
  }
  async function pickMuon() {
    const all = (await DB.all('thumbs')).sort((a, b) => b.t - a.t);
    const urls = all.map(r => URL.createObjectURL(new Blob([r.thumb], { type: 'image/jpeg' })));
    const chosen = new Set();
    sheet(`<h3>無音カメラの写真</h3><div class="gal" id="mg">${all.map((r, i) => `<button data-i="${i}"><img src="${urls[i]}" alt=""><span class="ck"></span></button>`).join('')}</div><div style="height:12px"></div><button class="btn wide" id="mgo" disabled>取り込む</button>`, (el, close) => {
      $('#mg', el).addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        const i = +b.dataset.i;
        if (chosen.has(i)) chosen.delete(i); else chosen.add(i);
        b.classList.toggle('sel', chosen.has(i));
        $('#mgo', el).disabled = !chosen.size;
        $('#mgo', el).textContent = chosen.size ? `${chosen.size}枚を取り込む` : '取り込む';
      });
      $('#mgo', el).onclick = () => { close(); urls.forEach(u => URL.revokeObjectURL(u)); importMuon([...chosen].sort((a, b) => all[a].t - all[b].t).map(i => all[i].id)); };
    });
  }

  /* ---------- PDF を作る ---------- */
  const QUAL = { light: { long: 1600, q: 0.7 }, std: { long: 2200, q: 0.8 }, high: { long: 2800, q: 0.9 } };
  function safeName(s) { return (s || 'スキャン').replace(/[\\/:*?"<>|#&'%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'スキャン'; }
  $('#eMake').onclick = () => {
    if (!pages.length) return;
    sheet(`<h3>PDFを作る</h3>
      <div class="field"><span>ファイル名</span><input id="xName" enterkeyhint="done"></div>
      <div class="field"><span>用紙</span><div class="seg" id="xSize"><button data-v="auto">自動</button><button data-v="a4">A4</button><button data-v="image">写真の比率</button></div></div>
      <div class="field"><span>画質</span><div class="seg" id="xQual"><button data-v="light">軽め</button><button data-v="std">標準</button><button data-v="high">高画質</button></div></div>
      <p class="note" id="xNote"></p>
      <div id="xBody"><button class="btn wide" id="xGo">${pages.length}ページの PDF を作る</button></div>`, (el, close) => {
      $('#xName', el).value = safeName($('#eTitle').value || defaultTitle());
      const note = () => { $('#xNote', el).textContent = ({ auto: 'A4 に近い書類は A4 に、レシートなどはそのままの形に。', a4: 'すべて A4 の用紙に収めます（余白が出ることがあります）。', image: '撮った書類の形のままのページにします。' })[S.size] + ' ' + ({ light: 'メールで送りやすい軽さ。', std: '読みやすさと軽さのバランス。', high: '細かい文字もくっきり。ファイルは大きめ。' })[S.qual]; };
      segBind($('#xSize', el), S.size, v => { S.size = v; KV.set('pdfSize', v); note(); });
      segBind($('#xQual', el), S.qual, v => { S.qual = v; KV.set('pdfQual', v); note(); });
      note();
      $('#xGo', el).onclick = () => buildPDF(el, safeName($('#xName', el).value), close);
    });
  };
  async function buildPDF(el, name, close) {
    const body = $('#xBody', el);
    body.innerHTML = `<div class="res"><div class="prog"><i id="xBar"></i></div><div class="note" id="xMsg">仕上げを待っています…</div></div>`;
    KV.set('scanTitle', name); $('#eTitle').value = name;
    try {
      await allDone();
      const bad = pages.filter(p => p.state !== 'ok');
      for (const p of bad) await queue(p);
      const Q = QUAL[S.qual], list = [];
      for (let i = 0; i < pages.length; i++) {
        $('#xMsg', el).textContent = `${i + 1} / ${pages.length} ページ`;
        $('#xBar', el).style.width = (100 * (i + 0.5) / pages.length) + '%';
        const r = await DB.get('pages', pages[i].id);
        if (!r || !r.outData) throw new Error(`${i + 1}ページ目の画像がありません`);
        let jpeg = new Uint8Array(r.outData);
        if (Math.max(r.outW, r.outH) > Q.long || Q.q < 0.9) {
          const im = await loadImage(new Blob([jpeg], { type: 'image/jpeg' }));
          const c = scaledCanvas(im, Q.long);
          const b = await toBlob(c, 'image/jpeg', Q.q);
          freeCanvas(c);
          jpeg = new Uint8Array(await b.arrayBuffer());
        }
        list.push({ jpeg, size: S.size });
        await sleep(0);
      }
      $('#xMsg', el).textContent = 'PDF にまとめています…';
      const bytes = PDFW.make(list, { title: name });
      $('#xBar', el).style.width = '100%';
      const file = new File([bytes], name + '.pdf', { type: 'application/pdf', lastModified: Date.now() });
      const url = URL.createObjectURL(file);
      body.innerHTML = `<div class="res">
        <div class="big">できました</div>
        <div class="note">${esc(file.name)}<br>${pages.length}ページ ・ ${fmtBytes(file.size)}</div>
        <button class="btn wide" id="xShare"><svg class="i"><use href="#i-share"/></svg>保存・共有</button>
        <a class="btn sub wide" id="xOpen" href="${url}" target="_blank" rel="noopener" style="text-decoration:none">開いて確認</a>
        <button class="btn sub wide" id="xDl"><svg class="i"><use href="#i-down"/></svg>ダウンロード</button>
        <p class="note">iPhone は「保存・共有」→「"ファイル"に保存」でファイルアプリへ。LINE やメールにもそのまま送れます。</p>
      </div>`;
      $('#xShare', el).onclick = async () => {
        const r = await shareOrDownload([file], name);
        if (r === 'retry') toast('もう一度「保存・共有」を押してください');
        else if (r === 'downloaded') toast('ダウンロードしました');
      };
      $('#xDl', el).onclick = () => { download(file); toast('ダウンロードしました'); };
    } catch (e) {
      body.innerHTML = `<div class="res"><div class="note" style="color:#ff6b5b">PDF を作れませんでした：${esc(e.message || e)}</div><button class="btn wide" id="xRetry">もう一度</button></div>`;
      $('#xRetry', el).onclick = () => buildPDF(el, name, close);
    }
  }

  /* ---------- 使い方 ---------- */
  $('#bHelp').onclick = () => sheet(`<h3>きれいPDF の使い方</h3>
    <p class="note"><b>1. 書類を画面に入れる</b>　青い枠が書類に合ったら、そのまま止めると<b>自動で撮影</b>（音は鳴りません）。手で撮るときはシャッター。続けて次のページを撮れます。</p>
    <p class="note"><b>2. 右下のページを開く</b>　仕上がりを「きれい・白黒・くっきり・元の色」から選べます。ずれていたら<b>切り抜き</b>で四隅を合わせ直し。</p>
    <p class="note"><b>3. PDFを作る</b>　「保存・共有」からファイルアプリ・LINE・メールへ。</p>
    <p class="note"><b>コツ</b>　書類より暗い机の上で、真上から。影が入っても自動で消します。</p>
    <p class="note">写真や PDF は端末の中だけで処理します（外に送られません）。</p>
    <button class="btn sub wide" data-x>閉じる</button>`, (el, close) => { $('[data-x]', el).onclick = close; });

  /* ---------- 起動 ---------- */
  async function restore() {
    try {
      const order = KV.get('scanOrder', []);
      const recs = await DB.all('pages');
      const byId = new Map(recs.map(r => [r.id, r]));
      const ids = order.filter(id => byId.has(id));
      for (const r of recs) if (!ids.includes(r.id)) { try { await DB.del('pages', r.id); } catch (e) { } }
      pages = ids.map(id => {
        const r = byId.get(id);
        const p = { id, srcW: r.srcW, srcH: r.srcH, quad: r.quad, rot: r.rot || 0, filter: r.filter || 'clean', camera: !!r.camera, found: !!r.found, t: r.t, outW: r.outW, outH: r.outH, state: r.prevData ? 'ok' : 'busy', prevURL: r.prevData ? URL.createObjectURL(new Blob([r.prevData], { type: 'image/jpeg' })) : null };
        return p;
      });
      pages.filter(p => p.state !== 'ok').forEach(queue);
    } catch (e) { pages = []; }
    paintStack();
  }
  async function boot() {
    paintAuto();
    requestPersist();
    await restore();
    const h = KV.get('handoff', null);
    if (location.hash === '#from-camera' && h && Date.now() - h.t < 10 * 60 * 1000) {
      KV.set('handoff', null);
      try { history.replaceState(null, '', 'scan.html'); } catch (e) { }
      importMuon(h.ids);
      return;
    }
    startCam();
    if (pages.length) toast(`前回のスキャン（${pages.length}ページ）が残っています`, { label: '開く', run: goEdit }, 6000);
  }
  // 撮影画面に戻ったら、リアルタイム検出を再開
  liveTick();
  boot();
})();
