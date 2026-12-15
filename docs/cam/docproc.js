/* docproc.js — 書類の検出・台形補正・きれい化（画面に依存しない純粋な計算）
   ブラウザ（window / Worker）と Node の両方で動く。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DocProc = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- 基本の画像演算 ---------- */

  // [1 4 6 4 1]/16 の分離型ぼかし
  function blur5(src, w, h) {
    const n = w * h, tmp = new Float32Array(n), out = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) {
        const a = x > 1 ? x - 2 : 0, b = x > 0 ? x - 1 : 0, c = x < w - 1 ? x + 1 : w - 1, d = x < w - 2 ? x + 2 : w - 1;
        tmp[o + x] = (src[o + a] + 4 * src[o + b] + 6 * src[o + x] + 4 * src[o + c] + src[o + d]) * 0.0625;
      }
    }
    for (let y = 0; y < h; y++) {
      const a = (y > 1 ? y - 2 : 0) * w, b = (y > 0 ? y - 1 : 0) * w, c = (y < h - 1 ? y + 1 : h - 1) * w, d = (y < h - 2 ? y + 2 : h - 1) * w, o = y * w;
      for (let x = 0; x < w; x++) out[o + x] = (tmp[a + x] + 4 * tmp[b + x] + 6 * tmp[o + x] + 4 * tmp[c + x] + tmp[d + x]) * 0.0625;
    }
    return out;
  }

  function splitBlur(rgba, w, h) {
    const n = w * h, R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) { R[i] = rgba[j]; G[i] = rgba[j + 1]; B[i] = rgba[j + 2]; }
    return [blur5(R, w, h), blur5(G, w, h), blur5(B, w, h)];
  }

  // 3チャンネルそれぞれの Sobel のうち一番強いものを採用（色の境目も拾う）
  function gradients(ch, w, h) {
    const n = w * h, gx = new Float32Array(n), gy = new Float32Array(n), mag = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        let best = -1, bx = 0, by = 0;
        for (let k = 0; k < ch.length; k++) {
          const c = ch[k];
          const p = c[i - w - 1], q = c[i - w], r = c[i - w + 1], s = c[i - 1], t = c[i + 1], u = c[i + w - 1], v = c[i + w], z = c[i + w + 1];
          const sx = (r + 2 * t + z) - (p + 2 * s + u), sy = (u + 2 * v + z) - (p + 2 * q + r);
          const m = sx * sx + sy * sy;
          if (m > best) { best = m; bx = sx; by = sy; }
        }
        gx[i] = bx / 8; gy[i] = by / 8; mag[i] = Math.sqrt(best) / 8;
      }
    }
    return { gx, gy, mag, w, h };
  }

  function otsu(vals, n, lo, hi) {
    const bins = 256, hist = new Float64Array(bins), sc = (bins - 1) / (hi - lo || 1);
    for (let i = 0; i < n; i++) { let b = Math.round((vals[i] - lo) * sc); if (b < 0) b = 0; else if (b > 255) b = 255; hist[b]++; }
    let sum = 0; for (let i = 0; i < bins; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, th = 128;
    for (let i = 0; i < bins; i++) {
      wB += hist[i]; if (!wB) continue;
      const wF = n - wB; if (!wF) break;
      sB += i * hist[i];
      const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; th = i; }
    }
    return lo + (th + 0.5) / sc;
  }

  function percentile(vals, n, p, step) {
    step = step || 1;
    const arr = [];
    for (let i = 0; i < n; i += step) arr.push(vals[i]);
    arr.sort((a, b) => a - b);
    return arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * (arr.length - 1))))] || 0;
  }

  function erode(m, w, h) {
    const o = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      o[i] = m[i] & m[i - 1] & m[i + 1] & m[i - w] & m[i + w];
    }
    return o;
  }
  function dilate(m, w, h) {
    const o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      o[i] = m[i] | (x > 0 ? m[i - 1] : 0) | (x < w - 1 ? m[i + 1] : 0) | (y > 0 ? m[i - w] : 0) | (y < h - 1 ? m[i + w] : 0);
    }
    return o;
  }

  // 連結成分（4近傍）。面積の大きい順に、各行の左右端だけ記録（凸包にはそれで足りる）
  function components(mask, w, h, minArea, maxCount) {
    const n = w * h, lab = new Int32Array(n), stack = new Int32Array(n);
    const comps = [];
    let next = 1;
    for (let s = 0; s < n; s++) {
      if (!mask[s] || lab[s]) continue;
      let sp = 0, area = 0, touch = 0;
      stack[sp++] = s; lab[s] = next;
      while (sp) {
        const i = stack[--sp], x = i % w, y = (i - x) / w;
        area++;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touch++;
        if (x > 0 && mask[i - 1] && !lab[i - 1]) { lab[i - 1] = next; stack[sp++] = i - 1; }
        if (x < w - 1 && mask[i + 1] && !lab[i + 1]) { lab[i + 1] = next; stack[sp++] = i + 1; }
        if (y > 0 && mask[i - w] && !lab[i - w]) { lab[i - w] = next; stack[sp++] = i - w; }
        if (y < h - 1 && mask[i + w] && !lab[i + w]) { lab[i + w] = next; stack[sp++] = i + w; }
      }
      if (area >= minArea) comps.push({ id: next, area, touch });
      next++;
    }
    comps.sort((a, b) => b.area - a.area);
    const top = comps.slice(0, maxCount);
    for (const c of top) {
      const pts = [];
      for (let y = 0; y < h; y++) {
        let mn = -1, mx = -1;
        const o = y * w;
        for (let x = 0; x < w; x++) if (lab[o + x] === c.id) { if (mn < 0) mn = x; mx = x; }
        if (mn >= 0) { pts.push([mn, y + 0.5]); pts.push([mx + 1, y + 0.5]); }
      }
      c.pts = pts;
    }
    return top;
  }

  /* ---------- 幾何 ---------- */

  function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }

  function hull(pts) {
    if (pts.length < 3) return pts.slice();
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    lo.pop(); up.pop();
    return lo.concat(up);
  }

  function polyArea(p) {
    let a = 0;
    for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; }
    return Math.abs(a) / 2;
  }

  // 凸包を、面積が一番減らない頂点から削って四角形にする
  function hullToQuad(h) {
    const p = h.slice();
    if (p.length < 4) return null;
    while (p.length > 4) {
      let mi = 0, mv = Infinity;
      for (let i = 0; i < p.length; i++) {
        const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
        const v = Math.abs(cross(a, b, c));
        if (v < mv) { mv = v; mi = i; }
      }
      p.splice(mi, 1);
    }
    return orderQuad(p);
  }

  // 左上・右上・右下・左下（画面座標で時計回り）に並べる
  function orderQuad(q) {
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    const s = q.map(p => [p[0], p[1]]).sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    // atan2 の昇順は画面座標で時計回り。左上（x+y 最小）から始める
    let k = 0, best = Infinity;
    for (let i = 0; i < 4; i++) { const v = s[i][0] + s[i][1]; if (v < best) { best = v; k = i; } }
    return [s[k], s[(k + 1) % 4], s[(k + 2) % 4], s[(k + 3) % 4]];
  }

  function isConvex(q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const c = cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
      if (Math.abs(c) < 1e-9) return false;
      const s = c > 0 ? 1 : -1;
      if (!sign) sign = s; else if (s !== sign) return false;
    }
    return true;
  }

  function angleOK(q, lo, hi) {
    for (let i = 0; i < 4; i++) {
      const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
      const v1x = a[0] - b[0], v1y = a[1] - b[1], v2x = c[0] - b[0], v2y = c[1] - b[1];
      const d = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
      if (!d) return false;
      const ang = Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / d))) * 180 / Math.PI;
      if (ang < lo || ang > hi) return false;
    }
    return true;
  }

  // 四角の「内側のふち − 外側のふち」の明るさの平均（紙なら＋、紙の上の写真なら−）
  function ringDiff(G, q) {
    const { w, h, L } = G;
    let sum = 0, n = 0;
    for (let i = 0; i < 4; i++) {
      const p = q[i], r = q[(i + 1) % 4], dx = r[0] - p[0], dy = r[1] - p[1], len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      for (let k = 1; k < 20; k++) {
        const t = k / 20, x = p[0] + dx * t, y = p[1] + dy * t;
        const xi = Math.round(x + nx * 5), yi = Math.round(y + ny * 5), xo = Math.round(x - nx * 5), yo = Math.round(y - ny * 5);
        if (xi < 0 || yi < 0 || xo < 0 || yo < 0 || xi >= w || xo >= w || yi >= h || yo >= h) continue;
        sum += L[yi * w + xi] - L[yo * w + xo]; n++;
      }
    }
    return n ? sum / n : 0;
  }

  function inQuad(p, q, tol) {
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      if (cross(a, b, p) / len < -tol) return false; // 時計回り：内側は cross >= 0
    }
    return true;
  }

  function lineIntersect(l1, l2) {
    // 線は点 p と方向 d
    const [p, d] = l1, [q, e] = l2;
    const den = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
    return [p[0] + d[0] * t, p[1] + d[1] * t];
  }

  function fitLine(pts) {
    let cur = pts;
    let line = null;
    for (let it = 0; it < 4; it++) {
      if (cur.length < 2) return null;
      let sw = 0, mx = 0, my = 0;
      for (const p of cur) { sw += p[2]; mx += p[0] * p[2]; my += p[1] * p[2]; }
      mx /= sw; my /= sw;
      let sxx = 0, sxy = 0, syy = 0;
      for (const p of cur) { const dx = p[0] - mx, dy = p[1] - my; sxx += p[2] * dx * dx; sxy += p[2] * dx * dy; syy += p[2] * dy * dy; }
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      const d = [Math.cos(th), Math.sin(th)];
      line = [[mx, my], d];
      const res = cur.map(p => Math.abs((p[0] - mx) * d[1] - (p[1] - my) * d[0]));
      const sorted = res.slice().sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      const lim = Math.max(0.75, 2.5 * med);
      const nxt = cur.filter((p, i) => res[i] <= lim);
      if (nxt.length === cur.length) break;
      cur = nxt;
    }
    line.count = cur.length;
    return line;
  }

  /* ---------- 書類の検出 ---------- */

  // 辺に沿って (1) 法線方向の勾配 (2) 内側と外側の色の差 を測る
  function sideSupport(G, p, q, T) {
    const { gx, gy, w, h, ch, L } = G;
    const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
    if (len < 6) return { g: 0, sp: 0, sn: 0, border: false };
    const nx = -dy / len, ny = dx / len; // 時計回りの四角形なら内向き
    const steps = Math.max(10, Math.min(90, Math.floor(len / 2.5)));
    const Ts = 34;
    let sg = 0, sp = 0, sn = 0, cnt = 0, out = 0;
    const [R, Gc, B] = ch;
    for (let k = 0; k < steps; k++) {
      const t = 0.05 + 0.9 * k / (steps - 1);
      const x = p[0] + dx * t, y = p[1] + dy * t;
      if (x < 7 || y < 7 || x > w - 8 || y > h - 8) { out++; continue; }
      let best = 0;
      for (let o = -2; o <= 2; o++) {
        const i = Math.round(y + ny * o) * w + Math.round(x + nx * o);
        const v = Math.abs(gx[i] * nx + gy[i] * ny);
        if (v > best) best = v;
      }
      let ri = 0, gi = 0, bi = 0, li = 0, ro = 0, go = 0, bo = 0, lo = 0;
      for (let o = 3; o <= 5; o += 2) {
        const a = Math.round(y + ny * o) * w + Math.round(x + nx * o);
        const b = Math.round(y - ny * o) * w + Math.round(x - nx * o);
        ri += R[a]; gi += Gc[a]; bi += B[a]; li += L[a];
        ro += R[b]; go += Gc[b]; bo += B[b]; lo += L[b];
      }
      const cd = Math.sqrt((ri - ro) ** 2 + (gi - go) ** 2 + (bi - bo) ** 2) / 2, ld = (li - lo) / 2;
      const s = Math.min(1, cd / Ts);
      if (ld >= -6) sp += s;
      if (ld <= 6) sn += s;
      sg += Math.min(1, best / T); cnt++;
    }
    if (cnt < steps * 0.35) return { g: 0, sp: 0, sn: 0, border: true };
    return { g: sg / cnt, sp: sp / cnt, sn: sn / cnt, border: false };
  }

  function scoreQuad(G, q, T) {
    const { w, h } = G;
    if (!q || !isConvex(q) || !angleOK(q, 30, 150)) return -1;
    const af = polyArea(q) / (w * h);
    if (af < 0.03 || af > 0.995) return -1;
    const sides = [];
    let borders = 0, P = 0, N = 0;
    for (let i = 0; i < 4; i++) {
      const r = sideSupport(G, q[i], q[(i + 1) % 4], T);
      sides.push(r);
      if (r.border) borders++; else { P += r.sp; N += r.sn; }
    }
    if (borders > 2) return -1;
    const pos = P >= N;
    let sum = 0, mn = 1;
    for (const r of sides) {
      const s = r.border ? 0.45 : 0.5 * r.g + 0.5 * (pos ? r.sp : r.sn);
      sum += s; if (s < mn) mn = s;
    }
    return (0.55 * sum / 4 + 0.45 * mn) * (0.75 + 0.25 * Math.sqrt(af));
  }

  // ハフ変換で長い直線を拾い、4本の組み合わせから四角形の候補を作る（影に強い）
  function houghQuads(G) {
    const { gx, gy, mag, w, h, T } = G;
    const nT = 180, diag = Math.ceil(Math.hypot(w, h)), nR = 2 * diag + 1;
    const acc = new Float32Array(nT * nR);
    const cs = new Float32Array(nT), sn = new Float32Array(nT);
    for (let t = 0; t < nT; t++) { cs[t] = Math.cos(t * Math.PI / 180); sn[t] = Math.sin(t * Math.PI / 180); }
    const lim = 0.45 * T;
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, m = mag[i];
      if (m < lim) continue;
      const ux = gx[i] / m, uy = gy[i] / m;
      const j1 = Math.round(y + uy) * w + Math.round(x + ux), j2 = Math.round(y - uy) * w + Math.round(x - ux);
      if (m < mag[j1] || m < mag[j2]) continue;
      let th = Math.atan2(uy, ux); if (th < 0) th += Math.PI;
      const tb = Math.round(th * 180 / Math.PI) % 180;
      const wv = Math.min(m, 2 * T);
      for (let d = -3; d <= 3; d++) {
        let t = tb + d, flip = 1;
        if (t < 0) { t += 180; flip = -1; } else if (t >= 180) { t -= 180; flip = -1; }
        const r = Math.round(flip * (x * cs[t] + y * sn[t])) + diag;
        acc[t * nR + r] += wv * (1 - Math.abs(d) / 4);
      }
    }
    const lines = [];
    const rWin = Math.max(5, Math.round(diag * 0.02));
    for (let k = 0; k < 13; k++) {
      let bi = -1, bv = 0;
      for (let i = 0; i < acc.length; i++) if (acc[i] > bv) { bv = acc[i]; bi = i; }
      if (bi < 0 || bv < T * Math.min(w, h) * 0.07) break;
      const t = Math.floor(bi / nR), r = bi % nR - diag;
      lines.push([[r * cs[t], r * sn[t]], [-sn[t], cs[t]]]);
      for (let dt = -6; dt <= 6; dt++) {
        let tt = t + dt, rr = r;
        if (tt < 0) { tt += 180; rr = -r; } else if (tt >= 180) { tt -= 180; rr = -r; }
        for (let dr = -rWin; dr <= rWin; dr++) { const ri = rr + dr + diag; if (ri >= 0 && ri < nR) acc[tt * nR + ri] = 0; }
      }
    }
    // 画面のふちも「線」として足す（書類がはみ出しているとき用）
    lines.push([[0, 0], [1, 0]], [[0, h], [1, 0]], [[0, 0], [0, 1]], [[w, 0], [0, 1]]);
    const quads = [];
    const ang = l => Math.atan2(l[1][1], l[1][0]);
    const dAng = (a, b) => { let d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d) * 180 / Math.PI; };
    const nL = lines.length, mg = 0.02;
    for (let a = 0; a < nL; a++) for (let b = a + 1; b < nL; b++) {
      if (dAng(ang(lines[a]), ang(lines[b])) > 40) continue; // a,b は向かい合う辺
      for (let c = 0; c < nL; c++) {
        if (c === a || c === b) continue;
        for (let d = c + 1; d < nL; d++) {
          if (d === a || d === b) continue;
          if (a > c) continue; // 同じ組み合わせを2回作らない
          if (dAng(ang(lines[c]), ang(lines[d])) > 40) continue;
          if (dAng(ang(lines[a]), ang(lines[c])) < 30) continue;
          const p1 = lineIntersect(lines[a], lines[c]), p2 = lineIntersect(lines[c], lines[b]), p3 = lineIntersect(lines[b], lines[d]), p4 = lineIntersect(lines[d], lines[a]);
          if (!p1 || !p2 || !p3 || !p4) continue;
          const pts = [p1, p2, p3, p4];
          let okp = true;
          for (const p of pts) if (p[0] < -mg * w || p[0] > w * (1 + mg) || p[1] < -mg * h || p[1] > h * (1 + mg)) { okp = false; break; }
          if (!okp) continue;
          for (const p of pts) { p[0] = Math.max(0, Math.min(w, p[0])); p[1] = Math.max(0, Math.min(h, p[1])); }
          quads.push(orderQuad(pts));
        }
      }
    }
    return quads;
  }

  // 辺ごとに、法線方向で一番強い（同じ向きの）勾配を拾って直線を当て直す
  function refineWith(G, quad, T, bandFrac) {
    const { gx, gy, w, h } = G;
    const R = Math.max(3, Math.round(Math.min(w, h) * (bandFrac || 0.03)));
    const lines = [];
    for (let s = 0; s < 4; s++) {
      const p = quad[s], q = quad[(s + 1) % 4];
      const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
      const nx = -dy / len, ny = dx / len;
      const N = Math.max(12, Math.min(160, Math.floor(len / 3)));
      // 極性（内側が明るいか暗いか）を元の辺で決める
      let pol = 0;
      for (let k = 0; k < N; k++) {
        const t = 0.1 + 0.8 * k / (N - 1);
        const x = Math.round(p[0] + dx * t), y = Math.round(p[1] + dy * t);
        if (x < 1 || y < 1 || x > w - 2 || y > h - 2) continue;
        for (let o = -2; o <= 2; o++) {
          const xi = Math.round(x + nx * o), yi = Math.round(y + ny * o);
          if (xi < 1 || yi < 1 || xi > w - 2 || yi > h - 2) continue;
          const i = yi * w + xi; pol += gx[i] * nx + gy[i] * ny;
        }
      }
      pol = pol >= 0 ? 1 : -1;
      const pts = [];
      for (let k = 0; k < N; k++) {
        const t = 0.07 + 0.86 * k / (N - 1);
        const x0 = p[0] + dx * t, y0 = p[1] + dy * t;
        let best = 0, bo = 0;
        const vals = new Float32Array(2 * R + 1);
        for (let o = -R; o <= R; o++) {
          const x = Math.round(x0 + nx * o), y = Math.round(y0 + ny * o);
          if (x < 1 || y < 1 || x > w - 2 || y > h - 2) continue;
          const i = y * w + x, v = pol * (gx[i] * nx + gy[i] * ny);
          vals[o + R] = v;
          if (v > best) { best = v; bo = o; }
        }
        if (best < T * 0.3) continue;
        let off = bo;
        const a = bo - 1 >= -R ? vals[bo - 1 + R] : 0, c = bo + 1 <= R ? vals[bo + 1 + R] : 0;
        const den = a - 2 * best + c;
        if (den < 0) off += Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den));
        pts.push([x0 + nx * off, y0 + ny * off, best]);
      }
      const ln = pts.length >= Math.max(6, N * 0.25) ? fitLine(pts) : null;
      lines.push(ln && ln.count >= Math.max(5, N * 0.2) ? ln : [[p[0], p[1]], [dx / len, dy / len]]);
    }
    const out = [];
    for (let i = 0; i < 4; i++) {
      const c = lineIntersect(lines[(i + 3) % 4], lines[i]);
      if (!c) return quad;
      out.push(c);
    }
    const diag = Math.hypot(w, h);
    for (let i = 0; i < 4; i++) {
      if (Math.hypot(out[i][0] - quad[i][0], out[i][1] - quad[i][1]) > 0.08 * diag) return quad;
      out[i][0] = Math.max(0, Math.min(w, out[i][0]));
      out[i][1] = Math.max(0, Math.min(h, out[i][1]));
    }
    return isConvex(out) ? out : quad;
  }

  function prepare(rgba, w, h) {
    const ch = splitBlur(rgba, w, h);
    const G = gradients(ch, w, h);
    const p90 = percentile(G.mag, w * h, 0.9, 3);
    G.T = Math.max(7, Math.min(18, 0.9 * p90 + 4));
    G.ch = ch;
    const n = w * h, L = new Float32Array(n);
    for (let i = 0; i < n; i++) L[i] = 0.299 * ch[0][i] + 0.587 * ch[1][i] + 0.114 * ch[2][i];
    G.L = L;
    return G;
  }

  function candidates(G) {
    const { w, h, ch, mag } = G, n = w * h;
    const [R, Gc, B] = ch, L = G.L;
    const minA = n * 0.025, quads = [];
    const addFromMask = (mask, er) => {
      let m = mask;
      for (let k = 0; k < er; k++) m = erode(m, w, h);
      for (const c of components(m, w, h, minA, 3)) {
        const q = hullToQuad(hull(c.pts));
        if (q) quads.push(q);
      }
    };
    // (a) 明るさで分ける（白い紙は机より明るいことが多い）
    const t0 = otsu(L, n, 0, 255);
    for (const t of [t0, t0 - 18, t0 + 18]) {
      const m = new Uint8Array(n);
      for (let i = 0; i < n; i++) m[i] = L[i] > t ? 1 : 0;
      addFromMask(m, 2);
    }
    // (b) 画面のふちの色（＝机）からの色の差で分ける
    const ring = [];
    for (let x = 0; x < w; x += 2) { ring.push(x); ring.push((h - 1) * w + x); }
    for (let y = 0; y < h; y += 2) { ring.push(y * w); ring.push(y * w + w - 1); }
    const med = a => { const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };
    const br = med(ring.map(i => R[i])), bg = med(ring.map(i => Gc[i])), bb = med(ring.map(i => B[i]));
    const D = new Float32Array(n);
    let dmax = 1;
    for (let i = 0; i < n; i++) {
      const v = Math.sqrt((R[i] - br) ** 2 + (Gc[i] - bg) ** 2 + (B[i] - bb) ** 2);
      D[i] = v; if (v > dmax) dmax = v;
    }
    if (dmax > 20) {
      const td = Math.max(14, otsu(D, n, 0, dmax));
      const m = new Uint8Array(n);
      for (let i = 0; i < n; i++) m[i] = D[i] > td ? 1 : 0;
      addFromMask(m, 2);
    }
    // (c) 輪郭線で囲まれた広い領域（白い紙×白い机でも、ふちの影を拾える）
    const te = Math.max(4, percentile(mag, n, 0.82, 3));
    let em = new Uint8Array(n);
    for (let i = 0; i < n; i++) em[i] = mag[i] > te ? 1 : 0;
    em = dilate(em, w, h);
    const inv = new Uint8Array(n);
    for (let i = 0; i < n; i++) inv[i] = em[i] ? 0 : 1;
    addFromMask(inv, 1);
    for (const q of houghQuads(G)) quads.push(q);
    return quads;
  }

  /**
   * 書類の四隅を探す。rgba は小さめ（長辺 300〜480px 程度）を想定。
   * 戻り値 {quad:[[x,y]×4], score} か null。座標は入力画像のピクセル。
   */
  function detect(rgba, w, h, opts) {
    opts = opts || {};
    const G = prepare(rgba, w, h);
    const cands = candidates(G);
    const scored = [];
    for (const q of cands) {
      const s = scoreQuad(G, q, G.T);
      if (s > 0) scored.push({ q, s, a: polyArea(q) });
    }
    scored.sort((a, b) => b.s - a.s);
    let best = null;
    for (const c of scored.slice(0, 4)) {
      const r1 = refineWith(G, c.q, G.T, 0.035);
      const r2 = refineWith(G, r1, G.T, 0.015);
      const s2 = scoreQuad(G, r2, G.T);
      const pick = s2 >= c.s - 0.02 ? { q: r2, s: Math.max(s2, c.s) } : c;
      if (!best || pick.s > best.s) best = pick;
    }
    // 写真や色の帯など「紙の中の四角」を選んでいたら、それを囲む大きな四角（＝紙）を優先する
    if (best && ringDiff(G, best.q) < -22) {
      const ba = polyArea(best.q);
      let box = null;
      for (const c of scored) {
        if (c.s < 0.52 || c.a < 2 * ba) continue;
        if (!best.q.every(p => inQuad(p, c.q, 3))) continue;
        if (!box || c.s > box.s) box = c;
      }
      if (box) {
        const r = refineWith(G, refineWith(G, box.q, G.T, 0.035), G.T, 0.015);
        const s2 = scoreQuad(G, r, G.T);
        best = s2 >= box.s - 0.02 ? { q: r, s: Math.max(s2, box.s), outer: true } : { q: box.q, s: box.s, outer: true };
      }
    }
    const min = opts.minScore != null ? opts.minScore : 0.42;
    if (!best || best.s < min) return null;
    return { quad: best.q, score: best.s };
  }

  /** 大きめの画像で四隅を詰め直す（撮影後の仕上げ用） */
  function refine(rgba, w, h, quad) {
    const G = prepare(rgba, w, h);
    let q = refineWith(G, quad, G.T, 0.02);
    q = refineWith(G, q, G.T, 0.008);
    return q;
  }

  /* ---------- 台形補正 ---------- */

  function solve(A, b) {
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
      const d = A[i][i];
      if (Math.abs(d) < 1e-12) return null;
      for (let r = i + 1; r < n; r++) {
        const f = A[r][i] / d;
        for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
        b[r] -= f * b[i];
      }
    }
    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i];
      for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
      x[i] = s / A[i][i];
    }
    return x;
  }

  // from の4点を to の4点に移す射影変換（3×3、h8=1）
  function homography(from, to) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = from[i], [u, v] = to[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = solve(A, b);
    return h ? h.concat([1]) : null;
  }

  /** quad（src座標）を ow×oh の長方形に引き伸ばす。RGBA を返す */
  function warp(src, sw, sh, quad, ow, oh) {
    const H = homography([[0, 0], [ow, 0], [ow, oh], [0, oh]], quad);
    const out = new Uint8ClampedArray(ow * oh * 4);
    if (!H) return out;
    const [a, b, c, d, e, f, g, hh] = H;
    const mx = sw - 1, my = sh - 1;
    let o = 0;
    for (let y = 0; y < oh; y++) {
      const Y = y + 0.5;
      let nu = a * 0.5 + b * Y + c, nv = d * 0.5 + e * Y + f, dn = g * 0.5 + hh * Y + 1;
      for (let x = 0; x < ow; x++) {
        const u = nu / dn - 0.5, v = nv / dn - 0.5;
        nu += a; nv += d; dn += g;
        let x0 = Math.floor(u), y0 = Math.floor(v);
        let fx = u - x0, fy = v - y0;
        if (x0 < 0) { x0 = 0; fx = 0; } else if (x0 >= mx) { x0 = mx > 0 ? mx - 1 : 0; fx = mx > 0 ? 1 : 0; }
        if (y0 < 0) { y0 = 0; fy = 0; } else if (y0 >= my) { y0 = my > 0 ? my - 1 : 0; fy = my > 0 ? 1 : 0; }
        const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        out[o] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
        out[o + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
        out[o + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
        out[o + 3] = 255;
        o += 4;
      }
    }
    return out;
  }

  /**
   * 仕上がりの縦横比を、カメラの遠近を考えて推定する（Zhang & He 2007）。
   * quad は撮った写真そのものの座標（光軸 = 画像中心）であること。
   * 戻り値は 幅/高さ。うまく出ないときは辺の長さから。
   */
  function estimateAspect(quad, imgW, imgH, useCamera) {
    const [tl, tr, br, bl] = quad;
    const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const simple = Math.max(dist(tl, tr), dist(bl, br)) / Math.max(dist(tl, bl), dist(tr, br));
    if (!useCamera) return simple;
    const u0 = imgW / 2, v0 = imgH / 2;
    const P = p => [p[0] - u0, p[1] - v0, 1];
    const m1 = P(tl), m2 = P(tr), m3 = P(bl), m4 = P(br);
    const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const k2 = dot(cr(m1, m4), m3) / dot(cr(m2, m4), m3);
    const k3 = dot(cr(m1, m4), m2) / dot(cr(m3, m4), m2);
    const n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 * m2[2] - m1[2]];
    const n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 * m3[2] - m1[2]];
    let ratio = simple;
    if (Math.abs(n2[2] * n3[2]) > 1e-6) {
      const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
      const fmin = 0.3 * Math.max(imgW, imgH), fmax = 4 * Math.max(imgW, imgH);
      if (f2 > fmin * fmin && f2 < fmax * fmax) {
        const num = (n2[0] * n2[0] + n2[1] * n2[1]) / f2 + n2[2] * n2[2];
        const den = (n3[0] * n3[0] + n3[1] * n3[1]) / f2 + n3[2] * n3[2];
        if (num > 0 && den > 0) ratio = Math.sqrt(num / den);
      } else {
        // ほぼ正面から撮ったときは焦点距離が決まらない。そのときは正面とみなす
        const num = n2[0] * n2[0] + n2[1] * n2[1], den = n3[0] * n3[0] + n3[1] * n3[1];
        if (num > 0 && den > 0) ratio = Math.sqrt(num / den);
      }
    } else {
      const num = n2[0] * n2[0] + n2[1] * n2[1], den = n3[0] * n3[0] + n3[1] * n3[1];
      if (num > 0 && den > 0) ratio = Math.sqrt(num / den);
    }
    if (!isFinite(ratio) || ratio <= 0 || ratio / simple > 1.6 || simple / ratio > 1.6) return simple;
    return ratio;
  }

  /** 出力サイズ（幅・高さ）。A4 に近ければ A4 の比率にそろえる */
  function outputSize(quad, imgW, imgH, opts) {
    opts = opts || {};
    const maxLong = opts.maxLong || 2800;
    const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const [tl, tr, br, bl] = quad;
    let ratio = estimateAspect(quad, imgW, imgH, opts.camera !== false);
    if (opts.snapA4 !== false) {
      const a4 = 1 / Math.SQRT2;
      if (Math.abs(ratio - a4) / a4 < 0.05) ratio = a4;
      else if (Math.abs(ratio - 1 / a4) / (1 / a4) < 0.05) ratio = 1 / a4;
    }
    const wMax = Math.max(dist(tl, tr), dist(bl, br)), hMax = Math.max(dist(tl, bl), dist(tr, br));
    let long = Math.max(wMax, hMax);
    if (opts.minLong) long = Math.max(long, opts.minLong);
    long = Math.min(long, maxLong);
    let W, H;
    if (ratio >= 1) { W = long; H = long / ratio; } else { H = long; W = long * ratio; }
    return { w: Math.max(1, Math.round(W)), h: Math.max(1, Math.round(H)), ratio };
  }

  /* ---------- きれい化 ---------- */

  // 紙の明るさ（影・ムラ込み）を粗い格子で推定する
  function gridSize(w, h) {
    const f = Math.max(2, Math.round(Math.max(w, h) / 140));
    return { f, bw: Math.ceil(w / f), bh: Math.ceil(h / f) };
  }

  // ブロックごとの「明るい側」の値（上位2〜3番目の平均＝ノイズ1点に引っ張られない）＋最大値フィルタ
  function rawGrid(px, w, h, chIdx, S) {
    const { f, bw, bh } = S;
    const g = new Float32Array(bw * bh);
    for (let by = 0; by < bh; by++) {
      const y0 = by * f, y1 = Math.min(h, y0 + f);
      for (let bx = 0; bx < bw; bx++) {
        const x0 = bx * f, x1 = Math.min(w, x0 + f);
        let m1 = 0, m2 = 0, m3 = 0;
        for (let y = y0; y < y1; y++) {
          let i = (y * w + x0) * 4;
          for (let x = x0; x < x1; x++, i += 4) {
            const v = chIdx < 0 ? (px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8 : px[i + chIdx];
            if (v > m1) { m3 = m2; m2 = m1; m1 = v; } else if (v > m2) { m3 = m2; m2 = v; } else if (v > m3) m3 = v;
          }
        }
        g[by * bw + bx] = (m2 + m3) / 2 || m1;
      }
    }
    return maxFilter(g, bw, bh, 2);
  }

  function maxFilter(g, bw, bh, r) {
    const t = new Float32Array(bw * bh), o = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      let m = 0;
      const a = Math.max(0, x - r), b = Math.min(bw - 1, x + r);
      for (let k = a; k <= b; k++) { const v = g[y * bw + k]; if (v > m) m = v; }
      t[y * bw + x] = m;
    }
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      let m = 0;
      const a = Math.max(0, y - r), b = Math.min(bh - 1, y + r);
      for (let k = a; k <= b; k++) { const v = t[k * bw + x]; if (v > m) m = v; }
      o[y * bw + x] = m;
    }
    return o;
  }

  // 紙ではない所（写真・ベタ塗り）を見分ける。
  // 一番明るい紙から、明るさが「なだらかに」変わる所だけをたどる（影はなだらか、写真のふちは急）
  function paperMask(gL, bw, bh) {
    const n = bw * bh, P = percentile(gL, n, 0.9);
    const ok = new Uint8Array(n), q = new Int32Array(n);
    let qh = 0, qt = 0;
    for (let i = 0; i < n; i++) if (gL[i] >= 0.9 * P) { ok[i] = 1; q[qt++] = i; }
    while (qh < qt) {
      const i = q[qh++], x = i % bw, v = gL[i] * 0.88;
      const nb = [x > 0 ? i - 1 : -1, x < bw - 1 ? i + 1 : -1, i - bw, i + bw];
      for (const j of nb) {
        if (j < 0 || j >= n || ok[j]) continue;
        if (gL[j] >= v) { ok[j] = 1; q[qt++] = j; }
      }
    }
    if (!qt) ok.fill(1);
    return ok;
  }

  // 紙ではないブロックを、まわりの紙の値で外側から埋めていく → なめらかに
  function fillSmooth(g, ok, bw, bh) {
    g = g.slice();
    const v = ok.slice();
    let left = 0;
    for (let i = 0; i < v.length; i++) if (!v[i]) left++;
    let guard = bw + bh + 4;
    while (left > 0 && guard-- > 0) {
      const add = [];
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const i = y * bw + x;
        if (v[i]) continue;
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
          const j = yy * bw + xx;
          if (v[j]) { s += g[j]; c++; }
        }
        if (c) add.push(i, s / c);
      }
      if (!add.length) break;
      for (let k = 0; k < add.length; k += 2) { g[add[k]] = add[k + 1]; v[add[k]] = 1; left--; }
    }
    const box = (a, rr) => {
      const o = new Float32Array(bw * bh), o2 = new Float32Array(bw * bh);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        let s = 0, c = 0;
        for (let k = -rr; k <= rr; k++) { const xx = x + k; if (xx < 0 || xx >= bw) continue; s += a[y * bw + xx]; c++; }
        o[y * bw + x] = s / c;
      }
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        let s = 0, c = 0;
        for (let k = -rr; k <= rr; k++) { const yy = y + k; if (yy < 0 || yy >= bh) continue; s += o[yy * bw + x]; c++; }
        o2[y * bw + x] = s / c;
      }
      return o2;
    };
    g = box(box(box(g, 2), 2), 2);
    for (let i = 0; i < g.length; i++) if (g[i] < 8) g[i] = 8;
    return g;
  }

  function bgGrids(px, w, h, color) {
    const S = gridSize(w, h);
    const gL = rawGrid(px, w, h, -1, S);
    const ok = paperMask(gL, S.bw, S.bh);
    const mk = g => ({ g: fillSmooth(g, ok, S.bw, S.bh), f: S.f, bw: S.bw, bh: S.bh });
    if (!color) return [mk(gL)];
    return [mk(rawGrid(px, w, h, 0, S)), mk(rawGrid(px, w, h, 1, S)), mk(rawGrid(px, w, h, 2, S))];
  }

  function sampleGrid(B, x, y) {
    const gx = (x + 0.5) / B.f - 0.5, gy = (y + 0.5) / B.f - 0.5;
    let x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
    if (x0 < 0) { x0 = 0; fx = 0; } if (y0 < 0) { y0 = 0; fy = 0; }
    let x1 = x0 + 1, y1 = y0 + 1;
    if (x1 >= B.bw) { x1 = B.bw - 1; if (x0 > x1) x0 = x1; }
    if (y1 >= B.bh) { y1 = B.bh - 1; if (y0 > y1) y0 = y1; }
    const g = B.g, w = B.bw;
    return g[y0 * w + x0] * (1 - fx) * (1 - fy) + g[y0 * w + x1] * fx * (1 - fy) + g[y1 * w + x0] * (1 - fx) * fy + g[y1 * w + x1] * fx * fy;
  }

  // 行ごとに格子を補間した背景を作る（毎ピクセルの補間を軽くする）
  function bgRow(B, y, w, row) {
    for (let x = 0; x < w; x++) row[x] = sampleGrid(B, x, y);
    return row;
  }

  function powLUT(g) { const L = new Float32Array(4097); for (let i = 0; i <= 4096; i++) L[i] = Math.pow(i / 4096, g); return L; }

  function boxMean(A, w, h, r) {
    const W = w + 1, I = new Float64Array(W * (h + 1));
    for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += A[y * w + x]; I[(y + 1) * W + x + 1] = I[y * W + x + 1] + s; } }
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        o[y * w + x] = (I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
      }
    }
    return o;
  }

  function unsharp(L, w, h, amt) {
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const ym = y > 0 ? y - 1 : 0, yp = y < h - 1 ? y + 1 : h - 1;
      for (let x = 0; x < w; x++) {
        const xm = x > 0 ? x - 1 : 0, xp = x < w - 1 ? x + 1 : w - 1;
        const b = (L[ym * w + xm] + 2 * L[ym * w + x] + L[ym * w + xp] + 2 * L[y * w + xm] + 4 * L[y * w + x] + 2 * L[y * w + xp] + L[yp * w + xm] + 2 * L[yp * w + x] + L[yp * w + xp]) / 16;
        const i = y * w + x;
        o[i] = L[i] + amt * (L[i] - b);
      }
    }
    return o;
  }

  /**
   * 書類をきれいにする（px を書き換える）。
   * mode: 'clean'（きれい・カラー）/ 'gray'（白黒）/ 'bw'（くっきり2値）/ 'orig'（そのまま）
   */
  function enhance(px, w, h, mode) {
    if (!mode || mode === 'orig') return px;
    const n = w * h;
    // 1) 影とムラを消す：紙の明るさで割って 0..1 に
    const N = new Float32Array(n);
    if (mode === 'clean') {
      const C = bgGrids(px, w, h, true);
      const r0 = new Float32Array(w), r1 = new Float32Array(w), r2 = new Float32Array(w);
      const Rn = new Float32Array(n), Gn = new Float32Array(n), Bn = new Float32Array(n);
      for (let y = 0; y < h; y++) {
        bgRow(C[0], y, w, r0); bgRow(C[1], y, w, r1); bgRow(C[2], y, w, r2);
        for (let x = 0, i = y * w, j = i * 4; x < w; x++, i++, j += 4) {
          Rn[i] = px[j] / r0[x]; Gn[i] = px[j + 1] / r1[x]; Bn[i] = px[j + 2] / r2[x];
          N[i] = 0.299 * Rn[i] + 0.587 * Gn[i] + 0.114 * Bn[i];
        }
      }
      const bp = Math.min(0.15, Math.max(0, percentile(N, n, 0.004, 7) - 0.02));
      const wp = 0.9;
      const S = unsharp(N, w, h, 0.6);
      const sat = 1.25, LUT = powLUT(1.18);
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        const l = N[i];
        // 明るさは補正＋シャープ、色味は元の比率を保って少し鮮やかに
        let t = (S[i] - bp) / (wp - bp); t = t < 0 ? 0 : t > 1 ? 1 : t;
        const L2 = LUT[(t * 4096) | 0];
        const k = l > 1e-4 ? 1 / l : 0;
        let r = L2 + (Rn[i] * k * L2 - L2) * sat, g = L2 + (Gn[i] * k * L2 - L2) * sat, b = L2 + (Bn[i] * k * L2 - L2) * sat;
        // 紙の部分は真っ白に（色がうっすら残らないよう、明るい所は色を抑える）
        if (L2 > 0.97) { const m = (L2 - 0.97) / 0.03; r += (1 - r) * m; g += (1 - g) * m; b += (1 - b) * m; }
        px[j] = r * 255; px[j + 1] = g * 255; px[j + 2] = b * 255;
      }
      return px;
    }
    const B = bgGrids(px, w, h, false)[0];
    const row = new Float32Array(w);
    for (let y = 0; y < h; y++) {
      bgRow(B, y, w, row);
      for (let x = 0, i = y * w, j = i * 4; x < w; x++, i++, j += 4) {
        N[i] = ((px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) / 256) / row[x];
      }
    }
    const bp = Math.min(0.15, Math.max(0, percentile(N, n, 0.004, 7) - 0.02));
    if (mode === 'gray') {
      const wp = 0.9, LUT = powLUT(1.3);
      const S = unsharp(N, w, h, 0.7);
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        let t = (S[i] - bp) / (wp - bp); t = t < 0 ? 0 : t > 1 ? 1 : t;
        const v = LUT[(t * 4096) | 0] * 255;
        px[j] = px[j + 1] = px[j + 2] = v;
      }
      return px;
    }
    // bw：しきい値で白黒。細い線は「まわりより暗い」ことで拾う。ふちは少しだけなめらかに
    const T = new Float32Array(n);
    for (let i = 0; i < n; i++) { let t = (N[i] - bp) / (0.92 - bp); T[i] = t < 0 ? 0 : t > 1 ? 1 : t; }
    const M = boxMean(T, w, h, Math.max(3, Math.round(Math.max(w, h) / 200)));
    // まわりより暗い所をさらに暗く（細い線・かすれた文字を残す）
    for (let i = 0; i < n; i++) T[i] = T[i] - 0.8 * (M[i] - T[i]);
    let th = otsu(T, n, -0.5, 1.3);
    th = Math.max(0.4, Math.min(0.58, th));
    const lo = th - 0.06, hi = th + 0.06;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      let t = (T[i] - lo) / (hi - lo); t = t < 0 ? 0 : t > 1 ? 1 : t;
      const o = t * t * (3 - 2 * t) * 255;
      px[j] = px[j + 1] = px[j + 2] = o;
    }
    return px;
  }

  /** 四隅を少しだけ内側へ（紙のふちの机の映り込みを避ける） */
  function insetQuad(q, frac) {
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    return q.map(p => [p[0] + (cx - p[0]) * frac, p[1] + (cy - p[1]) * frac]);
  }

  return { insetQuad, detect, refine, warp, enhance, outputSize, estimateAspect, homography, orderQuad, isConvex, polyArea, _internal: { hull, hullToQuad, otsu, scoreQuad, prepare } };
}));
