"""きれいPDF の通しテスト。python3 e2e_scan.py chromium|webkit"""
import sys, time, json, os, math
from playwright.sync_api import sync_playwright
import pypdf
from PIL import Image

ENGINE = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
BASE = 'http://localhost:8123/cam/scan.html'
SHOT = f'/home/claude/bench/shots_{ENGINE}'
os.makedirs(SHOT, exist_ok=True)
meta = {m['name']: m for m in json.load(open('/home/claude/bench/set1/meta.json'))}
results = []
def check(name, ok, info=''):
    results.append((name, bool(ok), str(info)[:200])); print(('PASS ' if ok else 'FAIL ') + name + ('  ' + str(info)[:200] if info != '' else ''))

def cyc(q, t):
    best = 1e9
    for rev in (False, True):
        tt = t[::-1] if rev else t
        for r in range(4):
            best = min(best, max(math.hypot(q[i][0] - tt[(i + r) % 4][0], q[i][1] - tt[(i + r) % 4][1]) for i in range(4)))
    return best

def wait_idle(page, n=None, timeout=60000):
    cond = '!document.querySelector(".page .busy")' + (f' && document.querySelectorAll(".page").length==={n}' if n is not None else '')
    page.wait_for_function(cond, timeout=timeout)

with sync_playwright() as p:
    if ENGINE == 'chromium':
        br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=/home/claude/bench/doc_portrait.y4m'])
        ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=True, is_mobile=True, permissions=['camera'], accept_downloads=True)
    else:
        br = p.webkit.launch()
        ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=True, permissions=['camera'], accept_downloads=True)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('console', lambda m: errs.append('console.' + m.type + ': ' + m.text) if m.type == 'error' else None)
    page.goto(BASE)
    try:
        page.wait_for_function('document.querySelector("#v").videoWidth > 0', timeout=15000); page.wait_for_selector('#msg', state='hidden', timeout=8000); ok = True
    except Exception: ok = False
    check('scanner camera starts', ok)
    check('worker alive', page.evaluate('new Promise(r=>{const w=new Worker("worker.js");w.onmessage=e=>r(e.data.res);w.postMessage({id:1,cmd:"ping"})})') == 'pong')
    if ENGINE == 'chromium':
        # リアルタイム検出
        t0 = time.time()
        try:
            page.wait_for_function('document.querySelector("#poly").getAttribute("points").length > 10', timeout=8000); ok = True
        except Exception: ok = False
        check('live detection draws outline', ok, f'{time.time() - t0:.1f}s')
        page.screenshot(path=f'{SHOT}/scan_live.png')
        # 自動撮影（止めておくと 1 枚だけ撮れる）
        try:
            page.wait_for_function('document.querySelector("#pagesN").textContent === "1"', timeout=10000); ok = True
        except Exception: ok = False
        check('auto-capture takes the page', ok, page.inner_text('#status'))
        time.sleep(4)
        n = page.evaluate('KV.get("scanOrder",[]).length')
        check('no duplicate auto-capture while still', n == 1, n)
        # 撮った書類の四隅が正解に近いか
        rec = page.evaluate('DB.get("pages", KV.get("scanOrder")[0]).then(r=>({q:r.quad,w:r.srcW,h:r.srcH,found:r.found}))')
        m = meta['0003']; k = rec['w'] / m['W']
        truth = [[x * k, y * k] for x, y in m['quad']]
        err = cyc(rec['q'], truth) / math.hypot(rec['w'], rec['h'])
        check('captured page corners match truth (<1%)', rec['found'] and err < 0.01, f'{err*100:.2f}%')
        # 手動撮影
        page.click('#bShutter'); time.sleep(2.5)
        check('manual shutter adds page', page.evaluate('KV.get("scanOrder",[]).length') == 2)
        # 自動撮影オフ
        page.click('#bAuto'); check('auto toggle off', page.evaluate('KV.get("scanAuto")') is False and 'オフ' in page.inner_text('#bAuto'))
        page.click('#bAuto')
    # 写真の取り込み
    page.set_input_files('#fImg', ['/home/claude/bench/set1/0010.jpg', '/home/claude/bench/set1/0021.jpg'])
    try:
        page.wait_for_selector('#edit:not([hidden])', timeout=30000); wait_idle(page); ok = True
    except Exception as e: ok = False
    cnt = page.locator('.page').count()
    check('image import → editor', ok and cnt == (4 if ENGINE == 'chromium' else 2), cnt)
    recs = page.evaluate('Promise.all(KV.get("scanOrder").map(id=>DB.get("pages",id))).then(a=>a.map(r=>({q:r.quad,w:r.srcW,h:r.srcH,found:r.found,ow:r.outW,oh:r.outH})))')
    imp = recs[-2:]
    for r, nm in zip(imp, ['0010', '0021']):
        m = meta[nm]; k = r['w'] / m['W']
        e = cyc(r['q'], [[x * k, y * k] for x, y in m['quad']]) / math.hypot(r['w'], r['h'])
        check(f'imported {nm}: corners (<1%)', r['found'] and e < 0.01, f'{e*100:.2f}%')
        a = min(r['ow'], r['oh']) / max(r['ow'], r['oh'])
        check(f'imported {nm}: A4 aspect', abs(a - 1 / math.sqrt(2)) < 0.01, f'{a:.4f} {r["ow"]}x{r["oh"]}')
    page.screenshot(path=f'{SHOT}/scan_edit.png')
    # フィルター変更
    page.click('.page >> nth=0 >> [data-f="bw"]'); time.sleep(0.3); wait_idle(page)
    f0 = page.evaluate('DB.get("pages", KV.get("scanOrder")[0]).then(r=>r.filter)')
    check('per-page filter → bw', f0 == 'bw', f0)
    # 全ページ
    page.click('#allSeg [data-v="gray"]'); time.sleep(0.3); wait_idle(page)
    fl = page.evaluate('Promise.all(KV.get("scanOrder").map(id=>DB.get("pages",id))).then(a=>a.map(r=>r.filter))')
    check('all pages → gray', all(f == 'gray' for f in fl), fl)
    page.click('#allSeg [data-v="clean"]'); time.sleep(0.3); wait_idle(page)
    # 回転
    before = page.evaluate('DB.get("pages", KV.get("scanOrder")[0]).then(r=>[r.outW,r.outH])')
    page.click('.page >> nth=0 >> [data-a="rot"]'); time.sleep(0.3); wait_idle(page)
    after = page.evaluate('DB.get("pages", KV.get("scanOrder")[0]).then(r=>[r.outW,r.outH])')
    check('rotate swaps size', before[0] == after[1] and before[1] == after[0], (before, after))
    # 並べ替え
    o1 = page.evaluate('KV.get("scanOrder")')
    page.click('.page >> nth=0 >> [data-a="dn"]'); time.sleep(0.2)
    o2 = page.evaluate('KV.get("scanOrder")')
    check('move down', o2[1] == o1[0] and o2[0] == o1[1])
    page.click('.page >> nth=1 >> [data-a="up"]'); time.sleep(0.2)
    check('move up', page.evaluate('KV.get("scanOrder")') == o1)
    # 削除と元に戻す
    page.click('.page >> nth=0 >> [data-a="del"]'); time.sleep(0.3)
    check('delete page', page.locator('.page').count() == len(o1) - 1)
    page.click('.toast button'); time.sleep(0.3)
    check('undo delete', page.evaluate('KV.get("scanOrder")') == o1)
    # 切り抜き
    page.click('.page >> nth=0 >> [data-a="crop"]'); time.sleep(1.5)
    check('crop screen opens', page.is_visible('#crop'))
    page.screenshot(path=f'{SHOT}/scan_crop.png')
    h = page.evaluate('(()=>{const c=[...document.querySelectorAll("#cSvg circle")][0].getBoundingClientRect();return [c.x+c.width/2,c.y+c.height/2]})()')
    page.mouse.move(h[0], h[1]); page.mouse.down(); page.mouse.move(h[0] + 30, h[1] + 25, steps=6)
    check('loupe shows while dragging', page.is_visible('#loupe'))
    page.screenshot(path=f'{SHOT}/scan_crop_drag.png')
    page.mouse.up()
    page.click('#cDone'); time.sleep(0.5); wait_idle(page)
    check('crop done → back to editor', page.is_visible('#edit') and not page.is_visible('#crop'))
    # PDF の取り込み
    page.set_input_files('#fPdf', '/home/claude/bench/pdft/out.pdf')
    try:
        page.wait_for_function(f'document.querySelectorAll(".page").length==={len(o1) + 4}', timeout=40000); wait_idle(page); ok = True
    except Exception: ok = False
    check('PDF import adds 4 pages', ok, page.locator('.page').count())
    # PDF を作る
    page.fill('#eTitle', 'テスト見積書'); page.press('#eTitle', 'Enter')
    page.click('#eMake'); time.sleep(0.4)
    page.screenshot(path=f'{SHOT}/scan_export.png')
    page.click('#xGo')
    page.wait_for_selector('#xDl', timeout=60000)
    page.screenshot(path=f'{SHOT}/scan_done.png')
    with page.expect_download(timeout=10000) as dl:
        page.click('#xDl')
    d = dl.value; path = d.path()
    try:
        r = pypdf.PdfReader(path)
        n = len(r.pages)
        check('PDF downloads and opens', n == len(o1) + 4, (d.suggested_filename, n, os.path.getsize(path)))
        check('PDF title is set', r.metadata.title == 'テスト見積書', r.metadata.title)
        sizes = [(round(float(pg.mediabox.width)), round(float(pg.mediabox.height))) for pg in r.pages]
        check('A4-ish pages are A4', sizes[-4] == (595, 842) and sizes[-3] == (842, 595), sizes)
        os.system(f'cp "{path}" /home/claude/bench/out_{ENGINE}.pdf; pdftoppm -r 30 -png /home/claude/bench/out_{ENGINE}.pdf /home/claude/bench/shots_{ENGINE}/pdfpg')
    except Exception as e:
        check('PDF downloads and opens', False, e)
    page.keyboard.press('Escape')
    page.mouse.click(195, 30); time.sleep(0.3)
    # 再読み込みで続きが残る
    cnt = page.locator('.page').count()
    page.evaluate('KV.set("scanAuto", false)')
    page.reload(); time.sleep(3)
    n = page.evaluate('KV.get("scanOrder",[]).length')
    check('session survives reload', n == cnt, (n, cnt))
    check('stack badge shows count', page.inner_text('#pagesN') == str(cnt), page.inner_text('#pagesN'))
    # 新規
    page.click('#bPages'); time.sleep(0.8)
    page.click('#eMore'); time.sleep(0.3); page.click('.dlg [data-v="1"]'); time.sleep(1.5)
    check('new scan clears pages', page.evaluate('KV.get("scanOrder",[]).length') == 0 and page.evaluate('DB.all("pages").then(a=>a.length)') == 0)
    # 使い方
    page.click('#bHelp'); time.sleep(0.3); page.screenshot(path=f'{SHOT}/scan_help.png'); check('help sheet', page.is_visible('.sheet'))
    check('no JS errors', not [e for e in errs if 'favicon' not in e], errs[:5])
    br.close()

fails = [r for r in results if not r[1]]
print(f'\n{ENGINE}: {len(results) - len(fails)}/{len(results)} passed')
json.dump(results, open(f'/home/claude/bench/e2e_scan_{ENGINE}.json', 'w'), ensure_ascii=False)
