/* pdfwriter.js — JPEG のページを並べた PDF を作る（外部ライブラリなし） */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PDFW = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const A4 = [595.28, 841.89];

  function ascii(s) {
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff;
    return u;
  }
  function utf16hex(s) {
    let h = 'FEFF';
    for (const ch of String(s)) {
      const cp = ch.codePointAt(0);
      if (cp > 0xffff) {
        const v = cp - 0x10000;
        h += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0');
      } else h += cp.toString(16).padStart(4, '0');
    }
    return '<' + h.toUpperCase() + '>';
  }
  const num = v => (Math.round(v * 100) / 100).toString();

  /** JPEG の幅・高さ・色数を読む（SOF マーカー） */
  function jpegInfo(b) {
    if (b[0] !== 0xff || b[1] !== 0xd8) return null;
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = (b[i + 2] << 8) | b[i + 3];
      if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) {
        return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9] };
      }
      i += 2 + len;
    }
    return null;
  }

  /**
   * ページの大きさと、画像を置く位置を決める。
   * size: 'auto'（A4に近ければA4、それ以外は画像の比率）/ 'a4'（A4に余白つきで収める）/ 'image'（画像の比率）
   */
  function layout(w, h, size) {
    const r = w / h, a4 = A4[0] / A4[1];
    const land = r > 1;
    const near = Math.abs((land ? 1 / r : r) - a4) / a4 < 0.06;
    if (size === 'a4' || (size === 'auto' && near)) {
      const pw = land ? A4[1] : A4[0], ph = land ? A4[0] : A4[1];
      if (near) return { pw, ph, dx: 0, dy: 0, dw: pw, dh: ph };
      const s = Math.min(pw / w, ph / h);
      const dw = w * s, dh = h * s;
      return { pw, ph, dx: (pw - dw) / 2, dy: (ph - dh) / 2, dw, dh };
    }
    // 画像の比率のまま。長いほうを A4 の長辺に合わせる
    const L = A4[1];
    const pw = land ? L : L * r, ph = land ? L / r : L;
    return { pw, ph, dx: 0, dy: 0, dw: pw, dh: ph };
  }

  /**
   * pages: [{ jpeg: Uint8Array, size?: 'auto'|'a4'|'image' }]
   * 戻り値: Uint8Array（PDF）
   */
  function make(pages, meta) {
    meta = meta || {};
    const chunks = [];
    let len = 0;
    const offs = [];
    const push = u => { chunks.push(u); len += u.length; };
    const str = s => push(ascii(s));
    push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // %PDF-1.4 + バイナリ印
    const obj = (id, body) => { offs[id] = len; str(id + ' 0 obj\n' + body + '\nendobj\n'); };
    const n = pages.length;
    const kids = pages.map((_, i) => (4 + 3 * i) + ' 0 R').join(' ');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [' + kids + '] /Count ' + n + ' >>');
    const d = meta.date || new Date();
    const p2 = v => String(v).padStart(2, '0');
    const ds = 'D:' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
    obj(3, '<< /Producer (KireiPDF) /Creator (KireiPDF) /Title ' + utf16hex(meta.title || 'scan') + ' /CreationDate (' + ds + ') >>');
    pages.forEach((pg, i) => {
      const info = jpegInfo(pg.jpeg);
      if (!info) throw new Error('JPEG ではないページがあります');
      const L = layout(info.w, info.h, pg.size || 'auto');
      const pid = 4 + 3 * i, cid = pid + 1, iid = pid + 2;
      obj(pid, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + num(L.pw) + ' ' + num(L.ph) + '] /Resources << /XObject << /Im' + i + ' ' + iid + ' 0 R >> /ProcSet [/PDF /ImageC /ImageB] >> /Contents ' + cid + ' 0 R >>');
      const cs = 'q ' + num(L.dw) + ' 0 0 ' + num(L.dh) + ' ' + num(L.dx) + ' ' + num(L.dy) + ' cm /Im' + i + ' Do Q';
      obj(cid, '<< /Length ' + cs.length + ' >>\nstream\n' + cs + '\nendstream');
      offs[iid] = len;
      const cspace = info.comps === 1 ? '/DeviceGray' : info.comps === 4 ? '/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]' : '/DeviceRGB';
      str(iid + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + info.w + ' /Height ' + info.h + ' /ColorSpace ' + cspace + ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + pg.jpeg.length + ' >>\nstream\n');
      push(pg.jpeg);
      str('\nendstream\nendobj\n');
    });
    const last = 3 + 3 * n;
    const xref = len;
    let x = 'xref\n0 ' + (last + 1) + '\n0000000000 65535 f \n';
    for (let id = 1; id <= last; id++) x += String(offs[id]).padStart(10, '0') + ' 00000 n \n';
    str(x);
    str('trailer\n<< /Size ' + (last + 1) + ' /Root 1 0 R /Info 3 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    const out = new Uint8Array(len);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  return { make, layout, jpegInfo, A4 };
}));
