"""無音カメラ・きれいPDF を組み立てて書き出す。\n使い方: python3 tools/cam/build.py docs/cam"""
import sys, os, shutil, json, time, math
from PIL import Image, ImageDraw, ImageFilter

SRC = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1]
V = sys.argv[2] if len(sys.argv) > 2 else time.strftime('%Y%m%d%H%M')
os.makedirs(OUT, exist_ok=True)
icons = open(os.path.join(SRC, 'icons.svg.html'), encoding='utf-8').read()

def text(name, dst=None, html=False):
    s = open(os.path.join(SRC, name), encoding='utf-8').read().replace('__V__', V)
    if html: s = s.replace('<!--ICONS-->', icons)
    open(os.path.join(OUT, dst or name), 'w', encoding='utf-8').write(s)

text('index.src.html', 'index.html', True)
text('scan.src.html', 'scan.html', True)
text('sw.src.js', 'sw.js')
for f in ['app.css', 'common.js', 'cam.js', 'scan.js', 'docproc.js', 'pdfwriter.js', 'worker.js']:
    text(f)
# pdf.js（pdfjs-dist 3.11.174 legacy）。ソース側に無ければ、書き出し先にあるものをそのまま使う
if os.path.isdir(os.path.join(SRC, 'vendor')):
    os.makedirs(os.path.join(OUT, 'vendor'), exist_ok=True)
    for f in os.listdir(os.path.join(SRC, 'vendor')):
        shutil.copy(os.path.join(SRC, 'vendor', f), os.path.join(OUT, 'vendor', f))

for app, name, start in (('cam', '無音カメラ', './'), ('scan', 'きれいPDF', './scan.html')):
    m = {"id": start, "name": name, "short_name": name, "start_url": start, "scope": "./", "display": "standalone",
         "orientation": "any", "background_color": "#000000", "theme_color": "#000000", "lang": "ja",
         "icons": [{"src": f"icon-{app}-192.png", "sizes": "192x192", "type": "image/png"},
                   {"src": f"icon-{app}-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"}]}
    json.dump(m, open(os.path.join(OUT, f'{app}.webmanifest'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

# ---- アイコン（1024 で描いて縮小） ----
S = 1024
def rr(d, box, r, **kw): d.rounded_rectangle(box, r, **kw)
def grad(c1, c2):
    im = Image.new('RGB', (S, S))
    for y in range(S):
        t = y / (S - 1)
        ImageDraw.Draw(im).line([(0, y), (S, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(c1, c2)))
    return im

def cam_icon():
    im = grad((28, 36, 44), (6, 8, 11)); d = ImageDraw.Draw(im)
    W = 18
    # カメラ本体
    rr(d, (170, 330, 854, 790), 90, outline=(244, 244, 245), width=W * 2)
    d.polygon([(380, 330), (430, 240), (594, 240), (644, 330)], fill=(244, 244, 245))
    d.ellipse((362, 410, 662, 710), outline=(108, 198, 255), width=W * 2)
    d.ellipse((462, 510, 562, 610), fill=(108, 198, 255))
    # 消音マーク
    d.ellipse((640, 600, 900, 860), fill=(6, 8, 11))
    d.ellipse((660, 620, 880, 840), fill=(255, 107, 91))
    cx, cy = 770, 730
    d.polygon([(cx - 62, cy - 26), (cx - 30, cy - 26), (cx + 8, cy - 62), (cx + 8, cy + 62), (cx - 30, cy + 26), (cx - 62, cy + 26)], fill=(255, 255, 255))
    d.line([(cx + 28, cy - 34), (cx + 72, cy + 34)], fill=(255, 255, 255), width=22)
    d.line([(cx + 72, cy - 34), (cx + 28, cy + 34)], fill=(255, 255, 255), width=22)
    return im

def scan_icon():
    im = grad((40, 120, 214), (14, 52, 120)); d = ImageDraw.Draw(im)
    # 紙
    sh = Image.new('L', (S, S), 0); ImageDraw.Draw(sh).rounded_rectangle((250, 170, 790, 880), 40, fill=150)
    sh = sh.filter(ImageFilter.GaussianBlur(30)); im.paste((5, 20, 50), (18, 26), sh)
    d.polygon([(240, 150), (640, 150), (780, 290), (780, 870), (240, 870)], fill=(255, 255, 255))
    d.polygon([(640, 150), (640, 290), (780, 290)], fill=(206, 222, 240))
    for i, w in enumerate([420, 360, 420, 300, 400, 260]):
        y = 380 + i * 72
        rr(d, (320, y, 320 + w, y + 26), 13, fill=(40, 52, 70) if i else (108, 198, 255))
    # きらり
    def star(cx, cy, r, c):
        pts = []
        for k in range(8):
            a = math.pi / 4 * k - math.pi / 2
            rad = r if k % 2 == 0 else r * 0.28
            pts.append((cx + rad * math.cos(a), cy + rad * math.sin(a)))
        d.polygon(pts, fill=c)
    star(790, 760, 120, (255, 214, 92)); star(870, 600, 52, (255, 255, 255))
    return im

for app, fn in (('cam', cam_icon), ('scan', scan_icon)):
    big = fn()
    for sz in (180, 192, 512):
        big.resize((sz, sz), Image.LANCZOS).save(os.path.join(OUT, f'icon-{app}-{sz}.png'))
print('built', OUT, V)
