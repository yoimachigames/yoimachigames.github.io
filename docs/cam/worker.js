/* worker.js — 重い画像処理を画面の裏で */
importScripts('docproc.js?v=202612152009');
self.onmessage = e => {
  const m = e.data;
  try {
    if (m.cmd === 'detect') {
      const r = DocProc.detect(new Uint8ClampedArray(m.buf), m.w, m.h);
      self.postMessage({ id: m.id, res: r });
    } else if (m.cmd === 'refine') {
      const q = DocProc.refine(new Uint8ClampedArray(m.buf), m.w, m.h, m.quad);
      self.postMessage({ id: m.id, res: q });
    } else if (m.cmd === 'process') {
      const out = DocProc.warp(new Uint8ClampedArray(m.buf), m.w, m.h, m.quad, m.ow, m.oh);
      DocProc.enhance(out, m.ow, m.oh, m.filter);
      self.postMessage({ id: m.id, res: { buf: out.buffer, w: m.ow, h: m.oh } }, [out.buffer]);
    } else if (m.cmd === 'ping') {
      self.postMessage({ id: m.id, res: 'pong' });
    }
  } catch (err) {
    self.postMessage({ id: m.id, error: String(err && err.message || err) });
  }
};
