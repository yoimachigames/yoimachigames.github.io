/* cam.js — 無音カメラ */
(() => {
  'use strict';
  const S = {
    ratio: KV.get('ratio', '4:3'),
    timer: KV.get('timer', 0),
    grid: KV.get('grid', false),
    quality: KV.get('quality', 'max'),
    mirrorSave: KV.get('mirrorSave', true),
    blink: KV.get('blink', true),
    facing: KV.get('facing', 'environment'),
    deviceId: null,
    lens: 'wide'
  };
  const RATIOS = ['4:3', '16:9', '1:1', 'full'];
  const RLABEL = { '4:3': '4:3', '16:9': '16:9', '1:1': '1:1', 'full': '全画面' };
  const video = $('#v'), vf = $('#vf'), stage = $('#stage');
  let photos = [];           // {id,t,w,h,size,thumbURL}
  let pending = 0;           // 書き出し中の枚数
  let camOK = false;

  /* ---------- 画面の大きさ ---------- */
  function ratioNum() { const [a, b] = S.ratio.split(':').map(Number); return a / b; }
  function boxAspect() {
    const r = stage.getBoundingClientRect();
    if (S.ratio === 'full') return r.width / r.height;
    const n = ratioNum();
    return r.height >= r.width ? 1 / n : n;
  }
  function layout() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const a = boxAspect();
    let w = r.width, h = w / a;
    if (h > r.height) { h = r.height; w = h * a; }
    vf.style.width = Math.round(w) + 'px';
    vf.style.height = Math.round(h) + 'px';
  }
  window.addEventListener('resize', () => requestAnimationFrame(layout));
  window.addEventListener('orientationchange', () => setTimeout(layout, 250));

  /* ---------- カメラ ---------- */
  function showMsg(title, text, btns) {
    const m = $('#msg');
    m.hidden = false;
    m.innerHTML = `<div><h2>${esc(title)}</h2><p>${esc(text)}</p><div style="display:grid;gap:10px">${(btns || []).map((b, i) => `<button class="btn ${i ? 'sub' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
    $$('button', m).forEach(b => b.onclick = () => btns[+b.dataset.i].run());
  }
  async function startCam() {
    camOK = false;
    const m = $('#msg');
    if (!Cam.supported()) {
      const [t, x] = camError(null);
      showMsg(t, x, [{ label: 'このページのURLをコピー', run: copyURL }]);
      return;
    }
    try {
      await Cam.start(video, { facing: S.facing, deviceId: S.deviceId, quality: S.quality });
      camOK = true;
      m.hidden = true;
      Cam.st.track.addEventListener('ended', () => { camOK = false; showMsg('カメラが止まりました', 'ほかのアプリがカメラを使った可能性があります。', [{ label: 'もう一度ひらく', run: startCam }]); });
      S.facing = Cam.st.facing === 'user' ? 'user' : 'environment';
      KV.set('facing', S.facing);
      const L = Cam.backLenses();
      if (S.facing === 'user') S.lens = 'front';
      else if (S.deviceId && S.deviceId === L.uw) S.lens = 'uw';
      else if (S.deviceId && S.deviceId === L.tele) S.lens = 'tele';
      else S.lens = 'wide';
      applyPreview();
      renderZoom();
      $('#bTorch').hidden = !Cam.st.torchOK;
      setTorchIcon();
      $('#bFlip').disabled = Cam.st.devices.length < 2 && !!Cam.st.devices.length;
    } catch (e) {
      const [t, x] = camError(e);
      const btns = [{ label: 'もう一度', run: startCam }];
      if (e && e.name === 'NotAllowedError') btns.push({ label: 'このページのURLをコピー（Safariで開く用）', run: copyURL });
      showMsg(t, x, btns);
    }
  }
  async function copyURL() {
    try { await navigator.clipboard.writeText(location.href); toast('コピーしました。Safari に貼り付けて開いてください'); }
    catch (e) { toast(location.href, null, 6000); }
  }
  function applyPreview() {
    const st = Cam.st;
    const dz = st.hw ? 1 : st.zoom;
    const mir = st.facing === 'user';
    video.style.transform = `${mir ? 'scaleX(-1) ' : ''}scale(${dz})`;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopBurst(); Cam.stop(); camOK = false; }
    else startCam();
  });

  /* ---------- ズーム ---------- */
  function renderZoom() {
    const st = Cam.st, L = Cam.backLenses(), row = $('#zoomrow');
    const chips = [];
    if (S.facing !== 'user' && L.uw) chips.push({ k: 'uw', label: '.5' });
    chips.push({ k: 'z1', label: '1', z: 1 });
    chips.push({ k: 'z2', label: '2', z: 2 });
    if (S.facing !== 'user' && L.tele) chips.push({ k: 'tele', label: '望遠' });
    const zmin = st.hw ? st.hw.min : 1;
    const zr = st.zoom / zmin;
    let act = S.lens === 'uw' ? 'uw' : S.lens === 'tele' ? 'tele' : (Math.abs(zr - 1) < 0.05 ? 'z1' : Math.abs(zr - 2) < 0.05 ? 'z2' : (zr < 2 ? 'z1' : 'z2'));
    row.innerHTML = chips.map(c => {
      let lab = c.label;
      if (c.k === act && (c.k === 'z1' || c.k === 'z2')) lab = (Math.round(zr * 10) / 10).toString().replace(/\.0$/, '') + '×';
      return `<button class="zc ${c.k === act ? 'on' : ''}" data-k="${c.k}">${esc(lab)}</button>`;
    }).join('');
    $$('button', row).forEach(b => b.onclick = () => pickZoom(chips.find(c => c.k === b.dataset.k)));
  }
  async function pickZoom(c) {
    const L = Cam.backLenses();
    if (c.k === 'uw' || c.k === 'tele') {
      if (S.lens === c.k) return;
      S.deviceId = L[c.k]; S.lens = c.k;
      await startCam();
      return;
    }
    if (S.lens === 'uw' || S.lens === 'tele') {
      S.deviceId = L.wide || null; S.lens = 'wide';
      await startCam();
    }
    const zmin = Cam.st.hw ? Cam.st.hw.min : 1;
    await Cam.setZoom(zmin * c.z);
    applyPreview(); renderZoom(); flashBadge(c.z + '×');
  }
  let badgeT = 0;
  function flashBadge(t) {
    const b = $('#zbadge'); b.textContent = t; b.hidden = false;
    clearTimeout(badgeT); badgeT = setTimeout(() => { b.hidden = true; }, 900);
  }
  // ピンチでズーム
  (() => {
    const pts = new Map();
    let d0 = 0, z0 = 1;
    vf.addEventListener('pointerdown', e => {
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; d0 = Math.hypot(a[0] - b[0], a[1] - b[1]); z0 = Cam.st.zoom; }
    });
    vf.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2 && d0 > 10 && camOK) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const zmin = Cam.st.hw ? Cam.st.hw.min : 1;
        Cam.setZoom(z0 * d / d0);
        applyPreview();
        flashBadge((Math.round(Cam.st.zoom / zmin * 10) / 10) + '×');
        renderZoom();
      }
    });
    const up = e => { pts.delete(e.pointerId); if (pts.size < 2) d0 = 0; };
    vf.addEventListener('pointerup', up); vf.addEventListener('pointercancel', up); vf.addEventListener('pointerleave', up);
    // iOS のページ全体のピンチ拡大を止める
    document.addEventListener('gesturestart', e => e.preventDefault());
  })();

  /* ---------- 撮影 ---------- */
  function blink(small) {
    if (!S.blink && !small) return;
    const b = $('#blink');
    b.classList.remove('go'); void b.offsetWidth; b.style.opacity = '';
    b.classList.add('go');
  }
  async function blobAB(b) { return b.arrayBuffer ? b.arrayBuffer() : new Response(b).arrayBuffer(); }

  async function capture(burst) {
    if (!camOK || !video.videoWidth) return false;
    if (pending >= (burst ? 2 : 4)) return false;
    const mirror = Cam.st.facing === 'user' && S.mirrorSave;
    const c = Cam.grab({ aspect: boxAspect(), mirror });
    if (!c) return false;
    blink(burst);
    pending++;
    const id = uid(), t = Date.now();
    try {
      const tc = scaledCanvas(c, 360);
      const tb = await toBlob(tc, 'image/jpeg', 0.8);
      freeCanvas(tc);
      const turl = URL.createObjectURL(tb);
      setThumb(turl, !burst);
      const b = await toBlob(c, 'image/jpeg', 0.93);
      const w = c.width, h = c.height;
      freeCanvas(c);
      const rec = { id, t, w, h, size: b.size };
      await DB.put('photos', { id, t, type: 'image/jpeg', data: await blobAB(b) });
      await DB.put('thumbs', Object.assign({ thumb: await blobAB(tb) }, rec));
      photos.unshift(Object.assign({ thumbURL: turl }, rec));
      return true;
    } catch (e) {
      freeCanvas(c);
      toast('保存できませんでした。空き容量を確認してください');
      return false;
    } finally { pending--; }
  }

  function setThumb(url, fly) {
    const img = $('#thumbImg');
    if (fly) {
      const r = vf.getBoundingClientRect(), t = $('#bThumb').getBoundingClientRect();
      const f = document.createElement('div');
      f.className = 'fly';
      Object.assign(f.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', opacity: '1' });
      f.innerHTML = `<img src="${url}" alt="">`;
      document.body.appendChild(f);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        Object.assign(f.style, { left: t.left + 'px', top: t.top + 'px', width: t.width + 'px', height: t.height + 'px', opacity: '.9' });
      }));
      setTimeout(() => { f.remove(); img.src = url; img.hidden = false; }, 380);
    } else { img.src = url; img.hidden = false; }
  }

  let counting = null;
  async function shoot() {
    if (counting) { counting.cancel(); return; }
    if (!S.timer) { await capture(false); return; }
    const box = $('#count');
    let left = S.timer, alive = true;
    counting = { cancel() { alive = false; } };
    box.hidden = false;
    while (left > 0 && alive) { box.textContent = left; await sleep(1000); left--; }
    box.hidden = true; counting = null;
    if (alive) await capture(false);
  }

  let burstT = 0, burstN = 0, holdT = 0, bursting = false;
  function startBurst() {
    bursting = true; burstN = 0;
    const sh = $('#bShutter');
    sh.classList.add('burst');
    const tick = async () => {
      if (!bursting) return;
      const ok = await capture(true);
      if (ok) burstN++;
      if (ok && bursting) $('#burstN').textContent = burstN;
      if (bursting && burstN < 300) burstT = setTimeout(tick, 120);
    };
    tick();
  }
  function stopBurst() {
    clearTimeout(holdT);
    if (!bursting) return;
    bursting = false; clearTimeout(burstT);
    $('#bShutter').classList.remove('burst');
    $('#burstN').textContent = '';
    if (burstN) setTimeout(() => toast(burstN + '枚 連写しました'), 250);
    setTimeout(() => { if (!bursting) $('#burstN').textContent = ''; }, 300);
  }
  (() => {
    const sh = $('#bShutter');
    let down = false;
    sh.addEventListener('pointerdown', e => {
      e.preventDefault();
      down = true; sh.classList.add('press');
      try { sh.setPointerCapture(e.pointerId); } catch (_) { }
      clearTimeout(holdT);
      if (!counting) holdT = setTimeout(() => { if (down) startBurst(); }, 420);
    });
    const end = e => {
      if (!down) return;
      down = false; sh.classList.remove('press');
      if (bursting) { stopBurst(); return; }
      clearTimeout(holdT);
      if (e.type === 'pointerup') shoot();
    };
    sh.addEventListener('pointerup', end);
    sh.addEventListener('pointercancel', end);
    sh.addEventListener('contextmenu', e => e.preventDefault());
    // キーボード（Bluetooth リモコンの音量キーは届かないので、Enter/スペース）
    sh.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); shoot(); } });
  })();

  /* ---------- 上のボタン ---------- */
  function setTorchIcon() {
    const b = $('#bTorch');
    b.classList.toggle('on', Cam.st.torch);
    b.querySelector('use').setAttribute('href', Cam.st.torch ? '#i-bolt' : '#i-bolt-off');
  }
  $('#bTorch').onclick = async () => { await Cam.setTorch(!Cam.st.torch); setTorchIcon(); };
  function paintTop() {
    const t = $('#bTimer');
    t.classList.toggle('on', !!S.timer);
    t.querySelector('small').textContent = S.timer ? S.timer + 's' : '';
    $('#bRatio').textContent = RLABEL[S.ratio];
    $('#bGrid').classList.toggle('on', S.grid);
    $('#grid').hidden = !S.grid;
  }
  $('#bTimer').onclick = () => { S.timer = S.timer === 0 ? 3 : S.timer === 3 ? 10 : 0; KV.set('timer', S.timer); paintTop(); toast(S.timer ? `タイマー ${S.timer}秒` : 'タイマー オフ'); };
  $('#bRatio').onclick = () => { S.ratio = RATIOS[(RATIOS.indexOf(S.ratio) + 1) % RATIOS.length]; KV.set('ratio', S.ratio); paintTop(); layout(); };
  $('#bGrid').onclick = () => { S.grid = !S.grid; KV.set('grid', S.grid); paintTop(); };
  $('#bFlip').onclick = async () => {
    S.facing = S.facing === 'user' ? 'environment' : 'user';
    S.deviceId = null;
    const L = Cam.backLenses();
    if (S.facing === 'environment' && L.wide) S.deviceId = L.wide;
    if (S.facing === 'user') { const f = Cam.st.devices.find(d => Cam.lensKind(d.label) === 'front'); if (f) S.deviceId = f.deviceId; }
    vf.animate && vf.animate([{ opacity: 1 }, { opacity: 0.2 }, { opacity: 1 }], { duration: 450 });
    await startCam();
  };
  $('#bSet').onclick = openSettings;

  function openSettings() {
    sheet(`<h3>設定</h3>
      <div class="field"><span>画質</span><div class="seg" id="sQ"><button data-v="max">最高（大きいファイル）</button><button data-v="std">標準</button></div></div>
      <div class="opt"><div>自撮りを見たまま保存<small>前面カメラの写真を左右反転して保存</small></div><button class="sw" id="sMir" aria-label="自撮りを反転"></button></div>
      <div class="opt"><div>撮影時に画面を一瞬暗く<small>撮れたことが目でわかる（音は出ません）</small></div><button class="sw" id="sBl" aria-label="撮影時の点滅"></button></div>
      <div style="height:14px"></div>
      <p class="note"><b>シャッター音は鳴りません。</b>写真は端末のこのアプリの中だけに入っています（外に送られません・位置情報も付きません）。写真アプリに入れるには、写真を開いて「保存・共有」→「画像を保存」。</p>
      <p class="note"><b>ホーム画面に追加</b>するとアプリのように使えて、写真も消えにくくなります。Safari の共有ボタン →「ホーム画面に追加」。</p>
      <p class="note" id="sUse"></p>
      <button class="btn sub wide" id="sClose">閉じる</button>`, (el, close) => {
      segBind($('#sQ', el), S.quality, v => { S.quality = v; KV.set('quality', v); startCam(); });
      const sw = (id, key) => { const b = $(id, el); b.classList.toggle('on', S[key]); b.onclick = () => { S[key] = !S[key]; KV.set(key, S[key]); b.classList.toggle('on', S[key]); }; };
      sw('#sMir', 'mirrorSave'); sw('#sBl', 'blink');
      $('#sClose', el).onclick = close;
      const st = Cam.st, v = video;
      let info = `今のカメラ：${v.videoWidth}×${v.videoHeight}`;
      if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(e => { $('#sUse', el).textContent = `${info}　／　使用中：${fmtBytes(e.usage || 0)}`; }).catch(() => { $('#sUse', el).textContent = info; });
      else $('#sUse', el).textContent = info;
      if (DB.memOnly) $('#sUse', el).textContent += '（この環境では保存領域が使えないため、ページを閉じると写真が消えます）';
    });
  }

  /* ---------- ギャラリー ---------- */
  let selMode = false;
  const sel = new Set();
  const fileCache = new Map(); // id -> File
  async function loadThumbs() {
    try {
      const all = await DB.all('thumbs');
      all.sort((a, b) => b.t - a.t);
      photos.forEach(p => URL.revokeObjectURL(p.thumbURL));
      photos = all.map(r => ({ id: r.id, t: r.t, w: r.w, h: r.h, size: r.size, thumbURL: URL.createObjectURL(new Blob([r.thumb], { type: 'image/jpeg' })) }));
      if (photos[0]) setThumb(photos[0].thumbURL, false);
    } catch (e) { photos = []; }
  }
  async function fileFor(id) {
    if (fileCache.has(id)) return fileCache.get(id);
    const r = await DB.get('photos', id);
    if (!r) return null;
    const f = new File([r.data], 'IMG_' + stamp(new Date(r.t)) + '.jpg', { type: 'image/jpeg', lastModified: r.t });
    fileCache.set(id, f);
    if (fileCache.size > 40) fileCache.delete(fileCache.keys().next().value);
    return f;
  }
  function openGallery() {
    $('#gal').hidden = false;
    selMode = false; sel.clear();
    renderGallery();
    Back.push(closeGallery);
  }
  function closeGallery() { $('#gal').hidden = true; selMode = false; sel.clear(); }
  $('#bThumb').onclick = openGallery;
  $('#galBack').onclick = () => Back.pop();
  $('#galSel').onclick = () => { selMode = !selMode; sel.clear(); renderGallery(); };

  function renderGallery() {
    $('#galTitle').textContent = selMode ? (sel.size ? `${sel.size}枚を選択` : '写真を選択') : `写真 ${photos.length}枚`;
    $('#galSel').textContent = selMode ? 'キャンセル' : '選択';
    $('#galSel').disabled = !photos.length;
    $('#galFoot').hidden = !selMode;
    ['#gShare', '#gPdf', '#gDel'].forEach(s => { $(s).disabled = !sel.size; });
    const body = $('#galBody');
    if (!photos.length) {
      body.innerHTML = `<div class="empty"><div><b>まだ写真がありません</b>シャッターを押すと、音を出さずに撮れます。<br>長押しで連写。</div></div>`;
      return;
    }
    let html = '', day = '';
    for (const p of photos) {
      const d = fmtDay(p.t);
      if (d !== day) { if (day) html += '</div>'; html += `<div class="gh">${esc(d)}</div><div class="gal">`; day = d; }
      html += `<button data-id="${esc(p.id)}" class="${sel.has(p.id) ? 'sel' : ''}" aria-label="${esc(d + ' ' + fmtTime(p.t))}"><img loading="lazy" src="${p.thumbURL}" alt="">${selMode ? '<span class="ck"></span>' : ''}</button>`;
    }
    html += '</div>';
    const keep = body.scrollTop;
    body.innerHTML = html;
    body.scrollTop = keep;
    $$('.gal button', body).forEach(b => b.onclick = () => {
      const id = b.dataset.id;
      if (selMode) {
        if (sel.has(id)) sel.delete(id); else { sel.add(id); fileFor(id); }
        b.classList.toggle('sel', sel.has(id));
        $('#galTitle').textContent = sel.size ? `${sel.size}枚を選択` : '写真を選択';
        ['#gShare', '#gPdf', '#gDel'].forEach(s => { $(s).disabled = !sel.size; });
      } else openViewer(photos.findIndex(p => p.id === id));
    });
  }
  async function shareIds(ids) {
    const files = [];
    let ready = true;
    for (const id of ids) { const f = fileCache.get(id); if (f) files.push(f); else ready = false; }
    if (!ready) {
      toast('準備しています…');
      for (const id of ids) await fileFor(id);
      toast('準備できました。もう一度「保存・共有」を押してください');
      return;
    }
    const r = await shareOrDownload(files, '写真');
    if (r === 'retry') toast('もう一度「保存・共有」を押してください');
    if (r === 'downloaded') toast(files.length > 1 ? `${files.length}枚をダウンロードしました` : 'ダウンロードしました');
  }
  async function deleteIds(ids) {
    const ok = await ask(ids.length > 1 ? `${ids.length}枚の写真を削除しますか？` : 'この写真を削除しますか？', '削除', { danger: true });
    if (!ok) return false;
    for (const id of ids) {
      await DB.del('photos', id); await DB.del('thumbs', id);
      fileCache.delete(id);
      const i = photos.findIndex(p => p.id === id);
      if (i >= 0) { URL.revokeObjectURL(photos[i].thumbURL); photos.splice(i, 1); }
    }
    const img = $('#thumbImg');
    if (photos[0]) img.src = photos[0].thumbURL; else { img.hidden = true; img.removeAttribute('src'); }
    toast(`${ids.length}枚 削除しました`);
    return true;
  }
  function toPdf(ids) {
    KV.set('handoff', { ids, t: Date.now() });
    location.href = 'scan.html#from-camera';
  }
  $('#gShare').onclick = () => shareIds([...sel]);
  $('#gPdf').onclick = () => { const ids = photos.filter(p => sel.has(p.id)).map(p => p.id).reverse(); toPdf(ids); };
  $('#gDel').onclick = async () => { if (await deleteIds([...sel])) { sel.clear(); selMode = photos.length > 0 && selMode; renderGallery(); } };

  /* ---------- 1枚表示（スワイプ・ピンチ） ---------- */
  let vi = 0;
  const urls = new Map();
  function openViewer(i) {
    vi = i;
    const strip = $('#vStrip');
    strip.innerHTML = photos.map((p, k) => `<div class="vslide" data-k="${k}"><img alt=""></div>`).join('');
    $('#view').hidden = false;
    $('#view').classList.remove('bare');
    Back.push(closeViewer);
    requestAnimationFrame(() => { strip.scrollLeft = vi * strip.clientWidth; loadAround(); });
  }
  function closeViewer() {
    $('#view').hidden = true;
    urls.forEach(u => URL.revokeObjectURL(u)); urls.clear();
    $('#vStrip').innerHTML = '';
    if (!$('#gal').hidden) renderGallery();
  }
  async function loadAround() {
    const p = photos[vi];
    if (!p) return;
    $('#vTitle').textContent = fmtDay(p.t) + ' ' + fmtTime(p.t);
    $('#vIdx').textContent = (vi + 1) + '/' + photos.length;
    const slides = $$('.vslide', $('#vStrip'));
    for (let k = 0; k < slides.length; k++) {
      const img = slides[k].firstElementChild;
      const id = photos[k] && photos[k].id;
      if (Math.abs(k - vi) <= 1) {
        if (!urls.has(id)) {
          img.src = photos[k].thumbURL;
          const f = await fileFor(id);
          if (f && Math.abs(k - vi) <= 1 && !$('#view').hidden) { const u = URL.createObjectURL(f); urls.set(id, u); img.src = u; }
        }
      } else if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); img.src = photos[k].thumbURL; resetZoom(img); }
    }
  }
  let scrollT = 0;
  $('#vStrip').addEventListener('scroll', () => {
    clearTimeout(scrollT);
    scrollT = setTimeout(() => {
      const s = $('#vStrip'), k = Math.round(s.scrollLeft / s.clientWidth);
      if (k !== vi && photos[k]) { const old = $$('.vslide img', s)[vi]; if (old) resetZoom(old); vi = k; loadAround(); }
    }, 90);
  }, { passive: true });
  $('#vBack').onclick = () => Back.pop();
  $('#vShare').onclick = () => { const p = photos[vi]; if (p) shareIds([p.id]); };
  $('#vPdf').onclick = () => { const p = photos[vi]; if (p) toPdf([p.id]); };
  $('#vDel').onclick = async () => {
    const p = photos[vi];
    if (!p) return;
    if (!(await deleteIds([p.id]))) return;
    if (!photos.length) { Back.pop(); return; }
    vi = Math.min(vi, photos.length - 1);
    const strip = $('#vStrip');
    urls.forEach(u => URL.revokeObjectURL(u)); urls.clear();
    strip.innerHTML = photos.map((q, k) => `<div class="vslide" data-k="${k}"><img alt=""></div>`).join('');
    requestAnimationFrame(() => { strip.scrollLeft = vi * strip.clientWidth; loadAround(); });
  };
  // ピンチ・ダブルタップで拡大
  const Z = new WeakMap();
  function zs(img) { let z = Z.get(img); if (!z) { z = { s: 1, x: 0, y: 0 }; Z.set(img, z); } return z; }
  function applyZ(img) { const z = zs(img); img.style.transform = z.s === 1 ? '' : `translate(${z.x}px,${z.y}px) scale(${z.s})`; $('#vStrip').classList.toggle('lock', z.s > 1.01); }
  function resetZoom(img) { const z = zs(img); z.s = 1; z.x = 0; z.y = 0; applyZ(img); }
  (() => {
    const strip = $('#vStrip');
    const pts = new Map();
    let base = null, lastTap = 0, moved = false;
    const cur = () => $$('.vslide img', strip)[vi];
    strip.addEventListener('pointerdown', e => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = false;
      const img = cur(); if (!img) return;
      const z = zs(img), r = img.getBoundingClientRect();
      const ox = r.left - z.x, oy = r.top - z.y; // 拡大前の左上
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        base = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, s: z.s, x: z.x, y: z.y, ox, oy };
      } else if (pts.size === 1 && z.s > 1) {
        base = { pan: true, sx: e.clientX, sy: e.clientY, x: z.x, y: z.y };
      }
    });
    strip.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      const p0 = pts.get(e.pointerId);
      if (Math.hypot(e.clientX - p0.x, e.clientY - p0.y) > 8) moved = true;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const img = cur(); if (!img || !base) return;
      const z = zs(img);
      if (pts.size === 2 && base.d) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const s = clamp(base.s * d / base.d, 1, 6);
        // 指の中心が同じ点を指し続けるように
        const px = (base.mx - base.ox - base.x) / base.s, py = (base.my - base.oy - base.y) / base.s;
        z.s = s; z.x = mx - base.ox - px * s; z.y = my - base.oy - py * s;
        applyZ(img);
      } else if (base.pan && pts.size === 1) {
        z.x = base.x + (e.clientX - base.sx); z.y = base.y + (e.clientY - base.sy);
        applyZ(img);
      }
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      const img = cur();
      if (img && zs(img).s < 1.03) resetZoom(img);
      if (pts.size === 0) {
        base = null;
        if (e.type === 'pointerup' && !moved) {
          const now = Date.now();
          if (now - lastTap < 300 && img) {
            const z = zs(img);
            if (z.s > 1) resetZoom(img);
            else {
              const r = img.getBoundingClientRect(), s = 2.5;
              const px = e.clientX - r.left, py = e.clientY - r.top;
              z.s = s; z.x = px - px * s; z.y = py - py * s; applyZ(img);
            }
            lastTap = 0;
          } else {
            lastTap = now;
            setTimeout(() => { if (lastTap === now) $('#view').classList.toggle('bare'); }, 300);
          }
        }
      } else if (pts.size === 1 && img && zs(img).s > 1) {
        const [p] = [...pts.values()]; const z = zs(img);
        base = { pan: true, sx: p.x, sy: p.y, x: z.x, y: z.y };
      }
    };
    strip.addEventListener('pointerup', up);
    strip.addEventListener('pointercancel', up);
  })();

  /* ---------- 起動 ---------- */
  async function boot() {
    paintTop();
    layout();
    requestPersist();
    await loadThumbs();
    startCam();
    if (isIOS() && !isStandalone() && !KV.get('tipHome')) {
      setTimeout(() => toast('共有ボタン →「ホーム画面に追加」でアプリになります', { label: 'OK', run: () => KV.set('tipHome', true) }, 7000), 1500);
    }
  }
  boot();
})();
