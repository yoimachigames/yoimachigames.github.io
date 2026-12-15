"""合成の「書類を撮った写真」を作る。正解の四隅つき。
python3 gen.py OUTDIR N SEED
"""
import sys, os, json, math, random
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont

OUT, N, SEED = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
os.makedirs(OUT, exist_ok=True)
rng = random.Random(SEED); nrng = np.random.default_rng(SEED)
FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
FONTB = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
WORDS = '本日の会議では来期の事業計画について議論しました売上目標と採用計画を確認し各部門の予算配分を見直すことに決まりました次回までに資料を準備してください株式会社ご確認のほどよろしくお願いいたします請求書見積書契約書'

def make_doc(kind, shape='a4'):
    W, H = {'a4': (1240, 1754), 'receipt': (480, 1500), 'card': (1060, 640)}[shape]
    paper = rng.choice([(255, 255, 255), (250, 250, 246), (246, 244, 236), (240, 243, 248)])
    im = Image.new('RGB', (W, H), paper); d = ImageDraw.Draw(im)
    sc = W / 1240 if shape != 'receipt' else 0.6
    fb = ImageFont.truetype(FONTB, 52); f = ImageFont.truetype(FONT, 26); fs = ImageFont.truetype(FONT, 20)
    y = 110
    d.text((110, y), rng.choice(['議事録', '請求書', '見積書', 'ご案内', '報告書']), font=fb, fill=(20, 20, 20)); y += 110
    if kind == 'color':
        d.rectangle((60, y, W - 60, y + 70), fill=rng.choice([(30, 90, 200), (200, 40, 40), (20, 140, 90)]))
        d.text((130, y + 14), '重要なお知らせ', font=f, fill=(255, 255, 255)); y += 110
    for para in range(rng.randint(4, 7)):
        for line in range(rng.randint(2, 5)):
            s = ''.join(rng.choice(WORDS) for _ in range(rng.randint(18, 36) if shape == 'a4' else rng.randint(6, 14)))
            d.text((110, y), s, font=f, fill=(25, 25, 25)); y += 44
            if y > H - 260: break
        y += 30
        if y > H - 300: break
    if kind in ('table', 'color'):
        ty = min(y, H - 420)
        for r in range(6):
            d.line((110, ty + r * 50, W - 110, ty + r * 50), fill=(40, 40, 40), width=2)
        for c in range(5):
            x = 110 + c * (W - 220) // 4
            d.line((x, ty, x, ty + 250), fill=(40, 40, 40), width=2)
    if kind == 'photo':
        px, py = 110, min(y, H - 560)
        g = np.zeros((380, 560, 3), np.uint8)
        for i in range(380):
            g[i, :, :] = (60 + i // 4, 90 + i // 6, 140)
        cv2.circle(g, (300, 200), 90, (40, 60, 30), -1)
        im.paste(Image.fromarray(g), (px, py))
    d.text((110, H - 120), '— ' + str(rng.randint(1, 9)) + ' —', font=fs, fill=(90, 90, 90))
    return np.array(im)[:, :, ::-1].copy()  # BGR

def background(kind, W, H):
    if kind == 'wood':
        base = np.zeros((H, W, 3), np.float32)
        x = np.linspace(0, 1, W)[None, :]; y = np.linspace(0, 1, H)[:, None]
        streak = np.sin((y * 40 + np.sin(x * 6) * 2) * math.pi) * 0.5 + 0.5
        n = cv2.resize(nrng.random((H // 8, W // 8)).astype(np.float32), (W, H))
        v = 0.55 + 0.25 * streak + 0.2 * n
        base[..., 0] = 40 * v; base[..., 1] = 85 * v; base[..., 2] = 140 * v
        return base
    if kind == 'darkgray':
        b = np.full((H, W, 3), rng.uniform(35, 70), np.float32)
    elif kind == 'midgray':
        b = np.full((H, W, 3), rng.uniform(95, 140), np.float32)
    elif kind == 'light':
        v = rng.uniform(175, 205); b = np.full((H, W, 3), v, np.float32); b[..., 0] *= 0.93
    elif kind == 'blue':
        b = np.zeros((H, W, 3), np.float32); b[...] = (150, 80, 40)
    elif kind == 'green':
        b = np.zeros((H, W, 3), np.float32); b[...] = (70, 120, 60)
    elif kind == 'black':
        b = np.full((H, W, 3), 18, np.float32)
    elif kind == 'tiles':
        b = np.full((H, W, 3), 150, np.float32)
        s = rng.randint(60, 120)
        for yy in range(0, H, s): b[yy:yy + 3, :, :] = 90
        for xx in range(0, W, s): b[:, xx:xx + 3, :] = 90
    elif kind == 'carpet':
        n = nrng.normal(0, 1, (H, W)).astype(np.float32)
        n = cv2.GaussianBlur(n, (0, 0), 1.2)
        b = np.zeros((H, W, 3), np.float32); b[...] = (60, 60, 110)
        b += n[..., None] * 25
    else:
        b = np.full((H, W, 3), 100, np.float32)
    n = cv2.resize(nrng.random((max(2, H // 40), max(2, W // 40))).astype(np.float32), (W, H))
    return b * (0.85 + 0.3 * n[..., None])

def rot(rx, ry, rz):
    cx, sx = math.cos(rx), math.sin(rx); cy, sy = math.cos(ry), math.sin(ry); cz, sz = math.cos(rz), math.sin(rz)
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]); Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]); Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return Rz @ Ry @ Rx

SHAPES = sys.argv[4].split(',') if len(sys.argv) > 4 else ['a4']
meta = []
bgs = ['wood', 'darkgray', 'midgray', 'light', 'blue', 'green', 'black', 'tiles', 'carpet']
kinds = ['text', 'table', 'color', 'photo']
i = 0
while i < N:
    portrait = rng.random() < 0.7
    W, H = (1440, 1920) if portrait else (1920, 1440)
    f = rng.uniform(0.72, 0.85) * max(W, H)
    bgk = bgs[i % len(bgs)]; dk = kinds[(i // len(bgs)) % len(kinds)]
    shape = SHAPES[i % len(SHAPES)]
    doc = make_doc(dk if shape == 'a4' else 'text', shape)
    dh, dw = doc.shape[:2]
    rz = rng.uniform(-0.45, 0.45) + (math.pi / 2 if (not portrait and rng.random() < 0.5) else 0)
    R = rot(rng.uniform(-0.6, 0.6), rng.uniform(-0.45, 0.45), rz)
    hw, hh = {'a4': (105, 148.5), 'receipt': (40, 125), 'card': (45.5, 27.5)}[shape]
    corners3 = np.array([[-hw, -hh, 0], [hw, -hh, 0], [hw, hh, 0], [-hw, hh, 0]], float)
    fill = rng.uniform(0.35, 0.85)
    Z = 2 * max(hw, hh) * f / (max(W, H) * fill) * 0.9
    T = np.array([rng.uniform(-0.12, 0.12) * Z * W / f, rng.uniform(-0.12, 0.12) * Z * H / f, Z])
    P = (R @ corners3.T).T + T
    if (P[:, 2] < 50).any(): continue
    uv = np.stack([f * P[:, 0] / P[:, 2] + W / 2, f * P[:, 1] / P[:, 2] + H / 2], 1)
    inside = ((uv[:, 0] > 4) & (uv[:, 0] < W - 4) & (uv[:, 1] > 4) & (uv[:, 1] < H - 4)).all()
    if not inside and rng.random() < 0.8: continue
    Hm = cv2.getPerspectiveTransform(np.float32([[0, 0], [dw, 0], [dw, dh], [0, dh]]), np.float32(uv))
    bg = background(bgk, W, H)
    # 紙の影（机に落ちる）
    sh = np.zeros((H, W), np.float32)
    cv2.fillConvexPoly(sh, (uv + np.array([rng.uniform(4, 14), rng.uniform(4, 14)])).astype(np.int32), 1.0)
    sh = cv2.GaussianBlur(sh, (0, 0), 9)
    bg *= (1 - 0.35 * sh)[..., None]
    warped = cv2.warpPerspective(doc, Hm, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    mask = cv2.warpPerspective(np.ones((dh, dw), np.float32), Hm, (W, H), flags=cv2.INTER_LINEAR)
    img = bg * (1 - mask[..., None]) + warped.astype(np.float32) * mask[..., None]
    # 照明：片側が暗い / 手やスマホの影
    x = np.linspace(-1, 1, W)[None, :]; y = np.linspace(-1, 1, H)[:, None]
    ang = rng.uniform(0, 2 * math.pi)
    grad = 1 - rng.uniform(0.05, 0.45) * (0.5 + 0.5 * (math.cos(ang) * x + math.sin(ang) * y))
    light = grad
    if rng.random() < 0.5:
        blob = np.zeros((H, W), np.float32)
        cx, cy = rng.uniform(0.2, 0.8) * W, rng.uniform(0.2, 0.8) * H
        cv2.ellipse(blob, (int(cx), int(cy)), (int(W * rng.uniform(0.15, 0.35)), int(H * rng.uniform(0.1, 0.3))), rng.uniform(0, 180), 0, 360, 1.0, -1)
        blob = cv2.GaussianBlur(blob, (0, 0), W * 0.04)
        light = light * (1 - rng.uniform(0.2, 0.45) * blob)
    tint = np.array([rng.uniform(0.85, 1.0), rng.uniform(0.92, 1.0), 1.0]) if rng.random() < 0.5 else np.array([1.0, 0.97, rng.uniform(0.85, 0.95)])
    img = img * light[..., None] * tint[None, None, :]
    img = cv2.GaussianBlur(img, (0, 0), rng.uniform(0.5, 1.3))
    img += nrng.normal(0, rng.uniform(1.5, 5), img.shape)
    img = np.clip(img, 0, 255).astype(np.uint8)
    name = f'{i:04d}'
    cv2.imwrite(os.path.join(OUT, name + '.jpg'), img, [cv2.IMWRITE_JPEG_QUALITY, rng.randint(80, 93)])
    img = cv2.imread(os.path.join(OUT, name + '.jpg'))
    for tag, long in (('s', 400), ('m', 1100)):
        sc = long / max(W, H)
        sm = cv2.resize(img, (round(W * sc), round(H * sc)), interpolation=cv2.INTER_AREA)
        rgba = cv2.cvtColor(sm, cv2.COLOR_BGR2RGBA)
        rgba.tofile(os.path.join(OUT, f'{name}.{tag}.rgba'))
        meta_wh = (rgba.shape[1], rgba.shape[0])
        if tag == 's': swh = meta_wh
        else: mwh = meta_wh
    meta.append({'name': name, 'W': W, 'H': H, 'quad': uv.tolist(), 'inside': bool(inside), 'bg': bgk, 'kind': dk, 's': swh, 'm': mwh,
                 'landscapeDoc': bool(abs(math.cos(rz)) < 0.7), 'shape': shape})
    i += 1
json.dump(meta, open(os.path.join(OUT, 'meta.json'), 'w'))
print('done', len(meta))
