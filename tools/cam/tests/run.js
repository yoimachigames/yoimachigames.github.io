// 検出の精度テスト: node run.js DIR
const fs = require('fs'), path = require('path');
const DP = require('/home/claude/cam/docproc.js');
const dir = process.argv[2];
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json')));
const verbose = process.argv.includes('-v');

function inPoly(px, py, P) { let c = false; for (let i = 0, j = 3; i < 4; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) c = !c; } return c; }
function iou(a, b, W, H) { let I = 0, U = 0; const s = 8; for (let y = s / 2; y < H; y += s) for (let x = s / 2; x < W; x += s) { const A = inPoly(x, y, a), B = inPoly(x, y, b); if (A && B) I++; if (A || B) U++; } return I / U; }
function cycErr(q, truth, diag) {
  // 並びの回転・向きの違いを許して、四隅の最大誤差（対角線比）
  let best = Infinity;
  for (const rev of [false, true]) {
    const t = rev ? truth.slice().reverse() : truth;
    for (let r = 0; r < 4; r++) {
      let m = 0;
      for (let i = 0; i < 4; i++) { const a = q[i], b = t[(i + r) % 4]; m = Math.max(m, Math.hypot(a[0] - b[0], a[1] - b[1])); }
      best = Math.min(best, m);
    }
  }
  return best / diag;
}

let okIn = 0, nIn = 0, ok = 0, miss = 0, bad = 0, tot = 0, t0 = Date.now(), tDet = 0, tRef = 0;
const byBg = {}, errs = [], aspErr = [];
for (const m of meta) {
  const s = new Uint8ClampedArray(fs.readFileSync(path.join(dir, m.name + '.s.rgba')).buffer);
  const md = new Uint8ClampedArray(fs.readFileSync(path.join(dir, m.name + '.m.rgba')).buffer);
  const diag = Math.hypot(m.W, m.H);
  let a = Date.now();
  const r = DP.detect(s, m.s[0], m.s[1]);
  tDet += Date.now() - a;
  tot++; if (m.inside) nIn++;
  const g = byBg[m.bg] || (byBg[m.bg] = { n: 0, ok: 0 });
  g.n++;
  if (!r) { miss++; if (verbose) console.log(m.name, m.bg, m.kind, 'MISS'); continue; }
  const k = m.m[0] / m.s[0];
  let q = r.quad.map(p => [p[0] * k, p[1] * k]);
  a = Date.now();
  q = DP.refine(md, m.m[0], m.m[1], q);
  tRef += Date.now() - a;
  const K = m.W / m.m[0];
  q = q.map(p => [p[0] * K, p[1] * K]);
  const e = m.inside ? cycErr(q, m.quad, diag) : (1 - iou(q, m.quad, m.W, m.H)) * 0.3;
  errs.push(e);
  if (e < 0.012) { ok++; g.ok++; if (m.inside) okIn++; } else { bad++; }
  if (m.inside && e < 0.012) {
    const os = DP.outputSize(DP.orderQuad(q), m.W, m.H, { snapA4: false });
    const target = os.ratio > 1 ? Math.SQRT2 : 1 / Math.SQRT2;
    aspErr.push(Math.abs(os.ratio - target) / target);
  }
  if (verbose && e >= 0.012) console.log(m.name, m.bg, m.kind, m.inside ? 'err ' + (e * 100).toFixed(2) + '%' : 'IoU ' + (1 - e / 0.3).toFixed(3), 'score', r.score.toFixed(2));
}
errs.sort((a, b) => a - b);
aspErr.sort((a, b) => a - b);
console.log(`total ${tot}  ok ${ok} (${(100 * ok / tot).toFixed(1)}%)  wrong ${bad}  miss ${miss}`);
console.log(`inside ${okIn}/${nIn} (${(100 * okIn / nIn).toFixed(1)}%)   out-of-frame (IoU>0.96) ${ok - okIn}/${tot - nIn}`);
console.log('median err', (100 * errs[errs.length >> 1]).toFixed(3) + '%', ' p90', (100 * errs[Math.floor(errs.length * 0.9)]).toFixed(3) + '%');
console.log('aspect err median', (100 * aspErr[aspErr.length >> 1]).toFixed(2) + '%', ' p90', (100 * aspErr[Math.floor(aspErr.length * 0.9)]).toFixed(2) + '%');
console.log('ms/img detect', (tDet / tot).toFixed(1), ' refine', (tRef / tot).toFixed(1));
for (const [k, v] of Object.entries(byBg)) console.log(' ', k.padEnd(9), `${v.ok}/${v.n}`);
