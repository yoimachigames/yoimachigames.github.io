"""Copy and resize the games' art into docs/ and build the press kits.

The game repositories are private, so this site keeps only the outputs. Run with the folders of the
working copies:  python3 tools/prepare_assets.py SORA HITOMANE RUBBER BRAND_OUT SITE_ART
"""
import cv2, numpy as np, pathlib, shutil, sys, zipfile, glob

SORA, HITO, RW, BRAND, ART = [pathlib.Path(p) for p in sys.argv[1:6]]
DOCS = pathlib.Path(__file__).resolve().parent.parent / 'docs'
IMG = DOCS / 'img'; PRESS = DOCS / 'press'


def load(p):
    im = cv2.imread(str(p), cv2.IMREAD_UNCHANGED)
    assert im is not None, p
    return im


def save(im, out, q=82):
    out = pathlib.Path(out); out.parent.mkdir(parents=True, exist_ok=True)
    if out.suffix == '.webp':
        cv2.imwrite(str(out), im, [cv2.IMWRITE_WEBP_QUALITY, q])
    elif out.suffix == '.jpg':
        cv2.imwrite(str(out), im[:, :, :3] if im.ndim == 3 else im, [cv2.IMWRITE_JPEG_QUALITY, 88])
    else:
        cv2.imwrite(str(out), im)


def width(im, w):
    if im.shape[1] <= w: return im
    return cv2.resize(im, (w, round(im.shape[0] * w / im.shape[1])), interpolation=cv2.INTER_AREA)


def cover(im, w, h, fx=0.5, fy=0.5):
    """Scale to cover w x h, then crop around (fx, fy)."""
    s = max(w / im.shape[1], h / im.shape[0])
    r = cv2.resize(im, (round(im.shape[1] * s), round(im.shape[0] * s)), interpolation=cv2.INTER_AREA)
    x = round((r.shape[1] - w) * fx); y = round((r.shape[0] - h) * fy)
    return r[y:y + h, x:x + w]


def no_alpha(im):
    return im[:, :, :3] if im.ndim == 3 and im.shape[2] == 4 else im


# ---- studio brand
b = IMG / 'brand'; b.mkdir(parents=True, exist_ok=True)
for n in ('yoimachi-logo-horizontal-dark.svg', 'yoimachi-logo-stacked-dark.svg', 'yoimachi-mark-dark.svg'):
    shutil.copy(BRAND / 'logo' / n, b / n)
ic = load(BRAND / 'icon/yoimachi-icon-1024.png')
save(cv2.resize(ic, (512, 512), interpolation=cv2.INTER_AREA), b / 'icon-512.png')
save(cv2.resize(ic, (180, 180), interpolation=cv2.INTER_AREA), b / 'apple-touch-icon.png')
save(load(BRAND / 'icon/yoimachi-favicon-32.png'), b / 'favicon-32.png')
save(load(BRAND / 'icon/yoimachi-favicon-64.png'), b / 'favicon-64.png')
save(load(ART / 'og.png'), b / 'og.jpg')
save(load(ART / 'hero.png'), b / 'hero.webp', 80)
save(load(ART / 'hero-phone.png'), b / 'hero-phone.webp', 80)

# ---- SORANOBORI
g = IMG / 'games/soranobori'
save(load(SORA / 'store/capsules/header_capsule_920x430.png'), g / 'card.webp')
save(width(load(SORA / 'store/library/library_hero_3840x1240.png'), 2400), g / 'hero.webp', 78)
save(width(load(SORA / 'store/library/library_logo_1280x720.png'), 900), g / 'logo.webp', 90)
og = cover(no_alpha(load(SORA / 'store/keyart/sns_card_1200x675.png')), 1200, 630)
for l in ('ja', 'en'): save(og, g / f'og-{l}.jpg')
for l in ('ja', 'en'):
    for p in sorted((SORA / 'store/screenshots' / l).glob('*.png')):
        save(width(no_alpha(load(p)), 1280), g / 'shots' / l / (p.stem + '.webp'))

# ---- HITOMANE
g = IMG / 'games/hitomane'
for l in ('ja', 'en'):
    save(load(HITO / f'art/out/store/header_capsule_920x430_{l}.png'), g / f'card-{l}.webp')
    save(width(load(HITO / f'art/out/store/library_logo_1280x720_{l}.png'), 900), g / f'logo-{l}.webp', 90)
    save(no_alpha(load(HITO / f'art/out/store/social_1200x630_{l}.png')), g / f'og-{l}.jpg')
    for p in sorted((HITO / 'art/out/screenshots' / l).glob('*.png')):
        save(width(no_alpha(load(p)), 1280), g / 'shots' / l / (p.stem + '.webp'))
save(width(load(HITO / 'art/out/store/library_hero_3840x1240.png'), 2400), g / 'hero.webp', 78)

# ---- Rubber Wings (store art is still to come: cards and banner are cut from screenshots)
g = IMG / 'games/rubber-wings'
shots = {l: sorted((RW / 'steam/store/screenshots' / l).glob('*.png')) for l in ('ja', 'en')}
aur = no_alpha(load(shots['ja'][5])); space = no_alpha(load(shots['ja'][6]))
save(cover(aur, 920, 430, 0.5, 1.0), g / 'card.webp')   # bottom: keeps the HUD out
save(cover(space, 2400, 775, 0.5, 0.6), g / 'hero.webp', 78)   # below the HUD
for l in ('ja', 'en'): save(cover(no_alpha(load(shots[l][5])), 1200, 630, 0.5, 0.4), g / f'og-{l}.jpg')
for l in ('ja', 'en'):
    for p in shots[l]:
        save(width(no_alpha(load(p)), 1280), g / 'shots' / l / (p.stem + '.webp'))


# ---- press kits (full-size originals)
def kit(name, files):
    PRESS.mkdir(parents=True, exist_ok=True)
    out = PRESS / name
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_STORED) as z:   # PNG and MP4 are already compressed
        for arc, src in files:
            z.write(src, arc)
    print(name, round(out.stat().st_size / 1e6, 1), 'MB', len(files), 'files')


def tree(root, pattern, prefix):
    root = pathlib.Path(root)
    return [(prefix + str(p.relative_to(root)), p) for p in sorted(root.glob(pattern)) if p.is_file()]


kit('yoimachi-brand.zip', tree(BRAND, '**/*.png', 'yoimachi/') + tree(BRAND, '**/*.svg', 'yoimachi/'))
kit('soranobori-presskit.zip',
    tree(SORA / 'store/screenshots', '*/*.png', 'soranobori/screenshots/')
    + [('soranobori/logo/soranobori-logo.png', SORA / 'store/library/library_logo_1280x720.png'),
       ('soranobori/keyart/keyart-3840x2160.png', SORA / 'store/keyart/keyart_3840x2160_no_logo.png'),
       ('soranobori/keyart/keyart-1920x1080-logo.png', SORA / 'store/keyart/keyart_1920x1080_logo.png'),
       ('soranobori/keyart/banner-3840x1240.png', SORA / 'store/library/library_hero_3840x1240.png'),
       ('soranobori/capsules/capsule-920x430.png', SORA / 'store/capsules/header_capsule_920x430.png'),
       ('soranobori/capsules/capsule-600x900.png', SORA / 'store/library/library_capsule_600x900.png'),
       ('soranobori/icon/icon-1024.png', SORA / 'store/community/icon_1024.png')]
    + tree(SORA / 'store/character', '*.png', 'soranobori/character/'))
kit('hitomane-presskit.zip',
    tree(HITO / 'art/out/screenshots', '*/*.png', 'hitomane/screenshots/')
    + [('hitomane/logo/' + p.name.replace('library_logo_1280x720', 'hitomane-logo'), p) for p in sorted((HITO / 'art/out/store').glob('library_logo_1280x720_*.png'))]
    + [('hitomane/keyart/keyvisual-3840x2160.png', HITO / 'art/out/store/keyvisual_clean_3840x2160.png'),
       ('hitomane/keyart/banner-3840x1240.png', HITO / 'art/out/store/library_hero_3840x1240.png')]
    + [('hitomane/keyart/' + p.name.replace('keyvisual_logo_1920x1080', 'keyvisual-logo'), p) for p in sorted((HITO / 'art/out/store').glob('keyvisual_logo_1920x1080_*.png'))]
    + [('hitomane/capsules/' + p.name, p) for p in sorted((HITO / 'art/out/store').glob('header_capsule_920x430_*.png'))]
    + [('hitomane/capsules/' + p.name, p) for p in sorted((HITO / 'art/out/store').glob('library_capsule_600x900_*.png'))])
kit('rubber-wings-presskit.zip', tree(RW / 'steam/store/screenshots', '*/*.png', 'rubber-wings/screenshots/'))
for l in ('ja', 'en'):
    shutil.copy(SORA / f'store/trailer/soranobori-trailer-{l}-1080p.mp4', PRESS / f'soranobori-trailer-{l}-1080p.mp4')
    shutil.copy(HITO / f'trailer/out/hitomane_trailer_{l}.mp4', PRESS / f'hitomane-trailer-{l}-1080p.mp4')
print('assets done')


# ---- browser games
# SORANOBORI demo: the browser build, with its share link pointed at this page.
demo = (SORA / 'dist/artifact-demo.html').read_text(encoding='utf-8')
import re
demo, n = re.subn(r"const SHARE_URL = '[^']*';", "const SHARE_URL = location.href.split(/[?#]/)[0];", demo)
assert n == 1, 'SHARE_URL line changed in the game build'
(DOCS / 'play/soranobori').mkdir(parents=True, exist_ok=True)
(DOCS / 'play/soranobori/index.html').write_text(demo, encoding='utf-8')
# HITOMANE: the public web edition (today's puzzle only), built straight into the site.
import os, subprocess
out = DOCS / 'play/hitomane'
shutil.rmtree(out, ignore_errors=True)
subprocess.run(['python3', 'build.py'], cwd=HITO, check=True, env=dict(os.environ, EDITION='web', OUT_DIR=str(out)))
print('play pages done')
