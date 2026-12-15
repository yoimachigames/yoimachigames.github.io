// 失敗例の可視化用: node dbg.js DIR name... → DIR/dbg_name.json (候補と結果)
const fs = require('fs'), path = require('path');
const DP = require('/home/claude/cam/docproc.js');
const dir = process.argv[2];
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json')));
for (const name of process.argv.slice(3)) {
  const m = meta.find(x => x.name === name);
  const s = new Uint8ClampedArray(fs.readFileSync(path.join(dir, name + '.s.rgba')).buffer);
  const [w, h] = m.s;
  const G = DP._internal.prepare(s, w, h);
  const out = { T: G.T, cands: [] };
  // candidates() は内部なので、detect を真似る
  const src = fs.readFileSync('/home/claude/cam/docproc.js', 'utf8');
  const r = DP.detect(s, w, h, { minScore: 0 });
  out.result = r;
  out.truth = m.quad.map(p => [p[0] * w / m.W, p[1] * h / m.H]);
  out.inside = m.inside;
  fs.writeFileSync(path.join(dir, 'dbg_' + name + '.json'), JSON.stringify(out));
  console.log(name, m.bg, m.kind, 'inside', m.inside, 'T', G.T.toFixed(1), 'score', r && r.score.toFixed(2), 'truthScore', DP._internal.scoreQuad(G, DP.orderQuad(out.truth), G.T).toFixed(2));
}
