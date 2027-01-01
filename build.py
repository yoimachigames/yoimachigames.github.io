"""Build the Yoimachi site into docs/ (served by GitHub Pages from the main branch's /docs folder).

    python3 build.py            # the site
    python3 build.py --preview  # links end in index.html, for viewing the files without a web server

Content lives in content/: site.json (studio and UI words), games.json (one entry per game),
devlog/*.ja.md and *.en.md (one file per language; front matter, then Markdown; {root} = the site root).
Pictures, play pages, trailers and press kits are already in docs/ (tools/prepare_assets.py makes them).
"""
import html, json, pathlib, re, sys, datetime
import markdown

ROOT = pathlib.Path(__file__).resolve().parent
DOCS = ROOT / 'docs'
PREVIEW = '--preview' in sys.argv
SITE = json.loads((ROOT / 'content/site.json').read_text(encoding='utf-8'))
GAMES = json.loads((ROOT / 'content/games.json').read_text(encoding='utf-8'))
URL = SITE['site_url'].rstrip('/')
LANGS = ('ja', 'en')
PAGES = []          # (path, lang) for the sitemap
E = html.escape


def lp(lang, path=''):
    """Site path of a page in a language: '' is the Japanese home, 'en/' the English one."""
    return ('en/' if lang == 'en' else '') + path


def rel(frm, to):
    """Relative link from page `frm` to site path `to` (both relative to the site root)."""
    depth = frm.count('/')
    r = '../' * depth + to
    if PREVIEW and (to == '' or to.endswith('/')):
        r += 'index.html'
    return r or './'


def mb(name):
    p = DOCS / 'press' / name
    return f'{p.stat().st_size / 1e6:.0f} MB' if p.exists() else ''


def head(lang, path, title, desc, image, alt_path, full_title=None):
    t = SITE[lang]
    ft = full_title or (f'{title} | {t["studio_full"]}' if title else f'{t["studio_full"]} | {t["tagline"]}')
    img = (URL + '/' + image) if URL else rel(path, image)
    out = [f'<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">',
           f'<title>{E(ft)}</title>', f'<meta name="description" content="{E(desc)}">',
           '<meta name="theme-color" content="#141733">',
           f'<meta property="og:type" content="website">', f'<meta property="og:site_name" content="{E(t["studio_full"])}">',
           f'<meta property="og:title" content="{E(title or t["studio_full"])}">', f'<meta property="og:description" content="{E(desc)}">',
           f'<meta property="og:image" content="{E(img)}">', '<meta name="twitter:card" content="summary_large_image">',
           f'<meta property="og:locale" content="{"ja_JP" if lang == "ja" else "en_US"}">']
    if URL:
        out += [f'<link rel="canonical" href="{URL}/{path}">', f'<meta property="og:url" content="{URL}/{path}">']
        if alt_path is not None:
            ja, en = (path, alt_path) if lang == 'ja' else (alt_path, path)
            out += [f'<link rel="alternate" hreflang="ja" href="{URL}/{ja}">', f'<link rel="alternate" hreflang="en" href="{URL}/{en}">',
                    f'<link rel="alternate" hreflang="x-default" href="{URL}/{en}">']
    out += [f'<link rel="icon" type="image/png" sizes="32x32" href="{rel(path, "img/brand/favicon-32.png")}">',
            f'<link rel="icon" type="image/png" sizes="64x64" href="{rel(path, "img/brand/favicon-64.png")}">',
            f'<link rel="apple-touch-icon" href="{rel(path, "img/brand/apple-touch-icon.png")}">',
            '<link rel="preconnect" href="https://fonts.googleapis.com">',
            '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
            '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Josefin+Sans:wght@400;600&family=Zen+Antique+Soft&family=Zen+Kaku+Gothic+New:wght@400;700&display=swap">',
            f'<link rel="stylesheet" href="{rel(path, "css/site.css")}">']
    return '\n'.join(out)


def nav(lang, path, alt_path, active):
    t = SITE[lang]; home = lp(lang)
    items = [('games', lp(lang) + '#games', t['nav_games']), ('devlog', lp(lang, 'devlog/'), t['nav_devlog']),
             ('press', lp(lang, 'press/'), t['nav_press'])]
    links = ''.join(f'<a href="{rel(path, to) if "#" not in to else rel(path, to.split("#")[0]) + "#" + to.split("#")[1]}"'
                    f'{" aria-current=\"page\"" if k == active else ""}>{E(label)}</a>' for k, to, label in items)
    other = 'en' if lang == 'ja' else 'ja'
    sw = (f'<a class="lang" href="{rel(path, alt_path)}" hreflang="{other}" lang="{other}">{E(t["lang_switch"])}</a>'
          if alt_path is not None else '')
    return (f'<a class="skip" href="#main">{E(t["skip"])}</a>'
            f'<header class="top"><div class="top-in">'
            f'<a class="brand" href="{rel(path, home)}"><img src="{rel(path, "img/brand/yoimachi-logo-horizontal-dark.svg")}" '
            f'alt="{E(t["studio_full"])}" width="152" height="60"></a>'
            f'<nav aria-label="{E(t["nav_games"])}">{links}{sw}</nav></div></header>')


def footer(lang, path):
    t = SITE[lang]; y = datetime.date.today().year
    extra = f' · <a href="{E(SITE["x_url"])}" rel="me">X</a>' if SITE['x_url'] else ''
    return (f'<footer class="foot"><div class="wrap foot-in">'
            f'<img src="{rel(path, "img/brand/yoimachi-mark-dark.svg")}" alt="" width="44" height="44">'
            f'<p><a href="{rel(path, lp(lang))}">{E(t["studio_full"])}</a> · <a href="{rel(path, lp(lang, "devlog/"))}">{E(t["nav_devlog"])}</a>'
            f' · <a href="{rel(path, lp(lang, "press/"))}">{E(t["nav_press"])}</a>{extra}</p>'
            f'<p class="small">© {y} {E(t["studio_full"])}</p></div></footer>')


def write(path, lang, title, desc, body, image='img/brand/og.jpg', alt_path=None, active=None, full_title=None, sitemap=True):
    doc = (f'<!doctype html>\n<html lang="{lang}">\n<head>\n{head(lang, path, title, desc, image, alt_path, full_title)}\n</head>\n'
           f'<body>\n{nav(lang, path, alt_path, active)}\n<main id="main">\n{body}\n</main>\n{footer(lang, path)}\n</body>\n</html>\n')
    out = DOCS / (path + 'index.html' if path == '' or path.endswith('/') else path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(doc, encoding='utf-8')
    if sitemap: PAGES.append(path)


# ---------------------------------------------------------------- pieces

def btn(href, label, cls=''):
    return f'<a class="btn {cls}" href="{E(href)}">{E(label)}</a>'


def wishlist(g, lang, small=False):
    """Store buttons: Steam (unless "steam": false) and the App Store (when the game has an "appstore" entry)."""
    t = SITE[lang]; s = ' small' if small else ''
    out = ''
    if g.get('steam', True):
        if g['steam_app_id']:
            out += btn(f'https://store.steampowered.com/app/{g["steam_app_id"]}/?utm_source=yoimachi_site&utm_campaign={g["slug"]}',
                       t['wishlist'], 'steam' + s)
        else:
            out += f'<span class="btn disabled{s}" aria-disabled="true">{E(t["wishlist_soon"])}</span>'
    if 'appstore' in g:
        if g['appstore'].get('id'):
            out += btn(f'https://apps.apple.com/{g["appstore"].get("store", "jp")}/app/id{g["appstore"]["id"]}', t['appstore'], 'primary' + s)
        else:
            out += f'<span class="btn disabled{s}" aria-disabled="true">{E(t["appstore_soon"])}</span>'
    return out


def game_card(g, lang, path):
    t = SITE[lang]; d = g[lang]; gp = lp(lang, f'games/{g["slug"]}/')
    play = btn(rel(path, g['play']), t['play_browser'], 'primary small') if g['play'] else ''
    return (f'<article class="card">'
            f'<a class="card-img" href="{rel(path, gp)}" tabindex="-1" aria-hidden="true">'
            f'<img src="{rel(path, "img/games/" + g["slug"] + "/" + g["card"][lang])}" alt="" width="920" height="430" loading="lazy"></a>'
            f'<div class="card-body"><h3><a href="{rel(path, gp)}">{E(d["title"])}</a></h3>'
            f'<p class="catch">{E(d["catch"])}</p>'
            f'<p class="meta">{E(d["genre"])} · {E(d["players"])}</p>'
            f'<div class="btns">{btn(rel(path, gp), t["details"], "small")}{play}</div></div></article>')


def read_posts(lang):
    posts = []
    for f in sorted((ROOT / 'content/devlog').glob(f'*.{lang}.md')):
        raw = f.read_text(encoding='utf-8')
        m = re.match(r'---\n(.*?)\n---\n(.*)', raw, re.S)
        meta = dict(line.split(': ', 1) for line in m.group(1).splitlines())
        slug = f.name[len('2026-12-13-'):-len(f'.{lang}.md')]
        posts.append(dict(meta, slug=slug, key=f.name[:-len(f'.{lang}.md')], body=m.group(2)))
    posts.sort(key=lambda p: p['key'], reverse=True)   # newest first; same day: later file name first
    return posts


def fmt_date(s, lang):
    d = datetime.date.fromisoformat(s)
    return f'{d.year}年{d.month}月{d.day}日' if lang == 'ja' else d.strftime('%B %-d, %Y')


def post_item(p, lang, path):
    pp = lp(lang, f'devlog/{p["slug"]}/')
    thumb = (f'<a class="post-thumb" href="{rel(path, pp)}" tabindex="-1" aria-hidden="true">'
             f'<img src="{rel(path, p["image"])}" alt="" loading="lazy" width="320" height="180"></a>') if p.get('image') else ''
    return (f'<li class="post">{thumb}<div><p class="date"><time datetime="{p["date"]}">{fmt_date(p["date"], lang)}</time></p>'
            f'<h3><a href="{rel(path, pp)}">{E(p["title"])}</a></h3><p>{E(p["summary"])}</p></div></li>')


# ---------------------------------------------------------------- pages

def home(lang):
    t = SITE[lang]; path = lp(lang); alt = lp('en' if lang == 'ja' else 'ja')
    posts = read_posts(lang)[:3]
    body = (f'<section class="hero"><picture><source media="(max-width: 700px)" srcset="{rel(path, "img/brand/hero-phone.webp")}">'
            f'<img class="hero-bg" src="{rel(path, "img/brand/hero.webp")}" alt="" width="2400" height="1000"></picture>'
            f'<div class="hero-in"><h1 class="hero-logo"><img src="{rel(path, "img/brand/yoimachi-logo-horizontal-dark.svg")}" '
            f'alt="{E(t["studio_full"])}" width="1821" height="720"></h1>'
            f'<p class="tagline">{E(t["tagline"])}</p><p class="lead">{E(t["intro"])}</p>'
            f'<div class="btns center">{btn("#games", t["see_games"], "primary")}{btn(rel(path, lp(lang, "devlog/")), t["read_devlog"])}</div>'
            f'</div></section>'
            f'<section class="wrap section" id="games"><h2>{E(t["games_h"])}</h2>'
            f'<div class="cards">{"".join(game_card(g, lang, path) for g in GAMES)}</div></section>'
            f'<section class="wrap section"><h2>{E(t["devlog_h"])}</h2><ul class="posts">{"".join(post_item(p, lang, path) for p in posts)}</ul>'
            f'<p><a class="more" href="{rel(path, lp(lang, "devlog/"))}">{E(t["devlog_all"])} →</a></p></section>'
            f'<section class="wrap section"><div class="panel"><h2>{E(t["press_h"])}</h2><p>{E(t["press_lead"])}</p>'
            f'<div class="btns">{btn(rel(path, lp(lang, "press/")), t["press_go"])}</div></div></section>')
    write(path, lang, '', t['description'], body, alt_path=alt, active=None)


def game_page(g, lang):
    t = SITE[lang]; d = g[lang]; s = g['slug']; path = lp(lang, f'games/{s}/')
    alt = lp('en' if lang == 'ja' else 'ja', f'games/{s}/')
    gi = lambda f: rel(path, f'img/games/{s}/{f}')
    title_html = (f'<img src="{gi(g["logo"][lang])}" alt="{E(d["title"])}" width="900" height="506">' if g['logo'] else E(d['title']))
    play = ''
    if g['play']:
        play = btn(rel(path, g['play']), d['play_label'], 'primary')
    trailer = ''
    if g['trailer']:
        tv = g['trailer'] + '-' + lang
        trailer = (f'<section class="block"><h2>{E(t["trailer_h"])}</h2><video controls preload="none" playsinline '
                   f'poster="{rel(path, "media/" + tv + ".jpg")}" width="1280" height="720">'
                   f'<source src="{rel(path, "media/" + tv + "-720p.mp4")}" type="video/mp4">{E(t["video_fallback"])}</video></section>')
    facts = ''.join(f'<div><dt>{E(t[k])}</dt><dd>{E(v)}</dd></div>' for k, v in (
        ('facts_genre', d['genre']), ('facts_players', d['players']), ('facts_platforms', d['platforms']),
        ('facts_languages', d['languages']), ('facts_release', d.get('release', t['tba'])), ('facts_price', d.get('price', t['tba']))))
    feats = ''.join(f'<li>{E(x)}</li>' for x in d['features'])
    phone = g.get('shots_shape') == 'phone'
    sw, sh = (804, 1748) if phone else (1280, 720)
    shots = ''.join(f'<a href="{gi("shots/" + lang + "/" + n + ".webp")}" title="{E(t["open_full"])}">'
                    f'<img src="{gi("shots/" + lang + "/" + n + ".webp")}" alt="{E(a)}" width="{sw}" height="{sh}" loading="lazy"></a>'
                    for n, a in zip(g['shots'], d['shot_alts']))
    body = (f'<section class="ghero"><img class="ghero-bg" src="{gi("hero.webp")}" alt="" width="2400" height="775">'
            f'<div class="ghero-in"><h1 class="{"glogo" if g["logo"] else "gtitle"}">{title_html}</h1></div></section>'
            f'<div class="wrap"><section class="intro"><p class="catch big">{E(d["catch"])}</p><p>{E(d["short"])}</p>'
            f'<div class="btns">{wishlist(g, lang) + play if g["steam_app_id"] else play + wishlist(g, lang)}</div>'
            + (f'<p class="note">{E(d["play_note"])}</p>' if g['play'] and d['play_note'] else '') +
            f'</section>'
            f'<div class="split">{trailer}<section class="block facts"><dl>{facts}</dl></section></div>'
            f'<section class="block"><h2>{E(t["features_h"])}</h2><ul class="feats">{feats}</ul></section>'
            f'<section class="block"><h2>{E(t["shots_h"])}</h2><div class="shots{" phone" if phone else ""}">{shots}</div></section>'
            f'<p class="block"><a class="more" href="{rel(path, lp(lang, "press/"))}#{s}">{E(t["press_link"])} →</a></p></div>')
    write(path, lang, d['title'], d['short'][:120], body, image=f'img/games/{s}/og-{lang}.jpg', alt_path=alt, active='games',
          full_title=f'{d["title"]}: {d["catch"]} | {t["studio_full"]}')


def devlog(lang):
    t = SITE[lang]; posts = read_posts(lang); other = read_posts('en' if lang == 'ja' else 'ja')
    other_slugs = {p['slug'] for p in other}
    path = lp(lang, 'devlog/')
    body = (f'<div class="wrap narrow section"><h1>{E(t["devlog_h"])}</h1>'
            f'<ul class="posts">{"".join(post_item(p, lang, path) for p in posts)}</ul></div>')
    write(path, lang, t['devlog_h'], t['description'], body, alt_path=lp('en' if lang == 'ja' else 'ja', 'devlog/'), active='devlog')
    for i, p in enumerate(posts):
        pp = lp(lang, f'devlog/{p["slug"]}/')
        alt = lp('en' if lang == 'ja' else 'ja', f'devlog/{p["slug"]}/') if p['slug'] in other_slugs else None
        root = rel(pp, '')
        if PREVIEW: root = root[:-len('index.html')]
        md = markdown.markdown(p['body'].replace('{root}', root), extensions=['extra'])
        if PREVIEW:
            md = re.sub(r'href="([^"]*/)"', lambda m: f'href="{m.group(1)}index.html"' if not m.group(1).startswith('http') else m.group(0), md)
        md = md.replace('<img ', '<img loading="lazy" ')
        newer = posts[i - 1] if i > 0 else None; older = posts[i + 1] if i + 1 < len(posts) else None
        pager = ''.join(x for x in (
            f'<a href="{rel(pp, lp(lang, "devlog/" + older["slug"] + "/"))}">← {E(t["older"])}<br><span>{E(older["title"])}</span></a>' if older else '<span></span>',
            f'<a class="r" href="{rel(pp, lp(lang, "devlog/" + newer["slug"] + "/"))}">{E(t["newer"])} →<br><span>{E(newer["title"])}</span></a>' if newer else ''))
        body = (f'<article class="wrap narrow section post-body"><p class="date"><time datetime="{p["date"]}">{fmt_date(p["date"], lang)}</time></p>'
                f'<h1>{E(p["title"])}</h1>{md}</article>'
                f'<nav class="wrap narrow pager" aria-label="{E(t["all_posts"])}">{pager}</nav>'
                f'<p class="wrap narrow"><a class="more" href="{rel(pp, lp(lang, "devlog/"))}">{E(t["all_posts"])}</a></p>')
        write(pp, lang, p['title'], p['summary'], body, image=p.get('image', 'img/brand/og.jpg'), alt_path=alt, active='devlog')


PRESS = {
    'ja': {
        'h1': '実況・メディアの方へ',
        'lead': '宵待舎のゲームを紹介してくださる方のためのページです。ここにあるものは、ゲームの紹介のために自由に使えます。',
        'rules_h': '実況・配信・動画のガイドライン',
        'rules': [
            '宵待舎のゲームは、実況・配信・動画投稿・切り抜き・収益化、すべて自由です。許可も連絡もいりません。',
            'ゲーム内の音楽と効果音も、配信や動画でそのまま使えます（どれも宵待舎がプログラムで作った音です）。',
            '概要欄などにゲーム名かこのサイトのアドレスを書いてもらえると、とてもうれしいです（任意です）。',
            'ヒトマネは推理ゲームです。動画のタイトルやサムネイルに答えを書かないでもらえると、見る人も一緒に推理できます（お願いです）。',
            'このページの素材は、ゲームを紹介する目的なら自由に使えます。縮小・切り抜きは大丈夫です。ロゴの色や形を変えるのは避けてください。',
            '宵待舎の公式アカウントや公式の配信だと誤解される名乗り方は、ご遠慮ください。',
        ],
        'studio_h': 'スタジオについて',
        'studio': [('名前', '宵待舎（よいまちしゃ）／ Yoimachi'), ('拠点', '日本'), ('つくっているもの', '夜にちょっと遊ぶのにちょうどいいゲーム（Steam・iPhone）')],
        'contact': '連絡先', 'contact_soon': '連絡用のメールアドレスは準備中です。',
        'brand_dl': 'スタジオのロゴ一式（PNG・SVG）',
        'kit': 'プレスキット（ロゴ・キーアート・スクリーンショット）', 'kit_rw': 'プレスキット（スクリーンショット。キーアートは準備中）', 'kit_soon': 'プレスキットは準備中です。スクリーンショットはゲームのページから保存できます。',
        'trailer_dl': 'トレーラー（1080p）', 'ja': '日本語版', 'en': '英語版', 'page': 'ゲームのページ',
        'ai_h': 'AI の使用について', 'dl_h': 'ダウンロード',
    },
    'en': {
        'h1': 'Press & creators',
        'lead': 'This page is for anyone covering Yoimachi games. Everything here is free to use for introducing the games.',
        'rules_h': 'Streams and videos',
        'rules': [
            'You can stream, record, upload, clip and monetize any Yoimachi game. No permission or notice needed.',
            'The in-game music and sound effects are fine to use in streams and videos too (all of it was made by Yoimachi in code).',
            'If you can, put the game name or a link to this site in your description. We really appreciate it (it\'s optional).',
            'HITOMANE is a deduction game. Please keep the answers out of video titles and thumbnails, so viewers can solve along with you.',
            'The materials on this page are free to use for introducing the games. Resizing and cropping are fine; please don\'t change the colours or shape of the logos.',
            'Please don\'t present yourself as an official Yoimachi account or an official stream.',
        ],
        'studio_h': 'About the studio',
        'studio': [('Name', 'Yoimachi (宵待舎, "the house that waits for evening")'), ('Based in', 'Japan'), ('What we make', 'Games for the evening (Steam and iPhone)')],
        'contact': 'Contact', 'contact_soon': 'A contact email address is coming soon.',
        'brand_dl': 'Studio logos (PNG and SVG)',
        'kit': 'Press kit (logos, key art, screenshots)', 'kit_rw': 'Press kit (screenshots; key art coming soon)', 'kit_soon': 'Press kit coming soon. Screenshots can be saved from the game page.',
        'trailer_dl': 'Trailer (1080p)', 'ja': 'Japanese', 'en': 'English', 'page': 'Game page',
        'ai_h': 'Use of AI', 'dl_h': 'Downloads',
    },
}


def press(lang):
    t = SITE[lang]; P = PRESS[lang]; path = lp(lang, 'press/')
    rules = ''.join(f'<li>{E(r)}</li>' for r in P['rules'])
    contact = (f'<a href="mailto:{E(SITE["contact_email"])}">{E(SITE["contact_email"])}</a>' if SITE['contact_email'] else E(P['contact_soon']))
    studio = ''.join(f'<div><dt>{E(k)}</dt><dd>{E(v)}</dd></div>' for k, v in P['studio']) + f'<div><dt>{E(P["contact"])}</dt><dd>{contact}</dd></div>'
    games = ''
    for g in GAMES:
        d = g[lang]; s = g['slug']
        facts = ''.join(f'<div><dt>{E(t[k])}</dt><dd>{E(v)}</dd></div>' for k, v in (
            ('facts_genre', d['genre']), ('facts_players', d['players']), ('facts_platforms', d['platforms']),
            ('facts_languages', d['languages']), ('facts_release', d.get('release', t['tba'])), ('facts_price', d.get('price', t['tba']))))
        dls = []
        if g.get('presskit'):
            dls.append(f'<li><a href="{rel(path, "press/" + g["presskit"])}" download>{E(P["kit_rw"] if not g["logo"] else P["kit"])}</a> <span class="small">ZIP · {mb(g["presskit"])}</span></li>')
        else:
            dls.append(f'<li>{E(P["kit_soon"])}</li>')
        if g['trailer']:
            for l in ('ja', 'en'):
                f = f'{s}-trailer-{l}-1080p.mp4'
                dls.append(f'<li><a href="{rel(path, "press/" + f)}" download>{E(P["trailer_dl"])} · {E(P[l])}</a> <span class="small">MP4 · {mb(f)}</span></li>')
        games += (f'<section class="block presscard" id="{s}"><h2>{E(d["title"])}</h2><p class="catch">{E(d["catch"])}</p><p>{E(d["short"])}</p>'
                  f'<dl class="facts">{facts}</dl><h3>{E(P["dl_h"])}</h3><ul class="dl">{"".join(dls)}</ul>'
                  f'<details><summary>{E(P["ai_h"])}</summary><p>{E(d["ai"])}</p></details>'
                  f'<p><a class="more" href="{rel(path, lp(lang, "games/" + s + "/"))}">{E(P["page"])} →</a></p></section>')
    body = (f'<div class="wrap narrow section"><h1>{E(P["h1"])}</h1><p class="lead-in">{E(P["lead"])}</p>'
            f'<section class="block panel"><h2>{E(P["rules_h"])}</h2><ul class="feats">{rules}</ul></section>'
            f'<section class="block"><h2>{E(P["studio_h"])}</h2><dl class="facts">{studio}</dl>'
            f'<ul class="dl"><li><a href="{rel(path, "press/yoimachi-brand.zip")}" download>{E(P["brand_dl"])}</a> <span class="small">ZIP · {mb("yoimachi-brand.zip")}</span></li></ul></section>'
            f'{games}</div>')
    write(path, lang, P['h1'], P['lead'], body, alt_path=lp('en' if lang == 'ja' else 'ja', 'press/'), active='press')


def not_found():
    # 404.html is served for any missing address, so it uses links from the site root ("/").
    global PREVIEW
    t, u = SITE['ja'], SITE['en']
    base = '/'
    css = base + 'css/site.css'
    doc = (f'<!doctype html>\n<html lang="ja">\n<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
           f'<title>404 | {E(t["studio_full"])}</title><meta name="robots" content="noindex">'
           f'<link rel="icon" type="image/png" href="{base}img/brand/favicon-32.png">'
           f'<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Josefin+Sans:wght@400;600&family=Zen+Antique+Soft&family=Zen+Kaku+Gothic+New:wght@400;700&display=swap">'
           f'<link rel="stylesheet" href="{css}"></head>\n<body><main class="wrap narrow section nf">'
           f'<img src="{base}img/brand/yoimachi-mark-dark.svg" alt="" width="120" height="120">'
           f'<h1>{E(t["notfound_h"])}</h1><p>{E(t["notfound_p"])}</p><p><a class="btn" href="{base}">{E(t["back_top"])}</a></p>'
           f'<h2 lang="en">{E(u["notfound_h"])}</h2><p lang="en">{E(u["notfound_p"])}</p><p lang="en"><a class="btn" href="{base}en/">{E(u["back_top"])}</a></p>'
           f'</main></body></html>\n')
    (DOCS / '404.html').write_text(doc, encoding='utf-8')


def sitemap():
    if not URL:
        (DOCS / 'robots.txt').write_text('User-agent: *\nAllow: /\n', encoding='utf-8')
        return
    urls = ''.join(f'<url><loc>{URL}/{p}</loc></url>' for p in PAGES)
    (DOCS / 'sitemap.xml').write_text(f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>\n', encoding='utf-8')
    (DOCS / 'robots.txt').write_text(f'User-agent: *\nAllow: /\nSitemap: {URL}/sitemap.xml\n', encoding='utf-8')


if __name__ == '__main__':
    (DOCS / '.nojekyll').write_text('', encoding='utf-8')
    for lang in LANGS:
        home(lang); devlog(lang); press(lang)
        for g in GAMES: game_page(g, lang)
    PAGES.append('sushi/')   # すしピタ！ブラウザ版（docs/sushi/ は yoimachi-factory/games/06-sushipita-web で作った物をそのまま置く）
    PAGES.append('tsume/')   # カピバラ詰め放題（docs/tsume/ は yoimachi-factory/games/08-kapi-tsume で作った物をそのまま置く）
    not_found(); sitemap()
    print('built', len(PAGES), 'pages', '(preview links)' if PREVIEW else '')
