"""端のケースのテスト（Chrome）"""
import time, json, os, math, glob
from playwright.sync_api import sync_playwright
import pypdf

BASE = 'http://localhost:8123/cam/'
results = []
def check(name, ok, info=''):
    results.append((name, bool(ok), str(info)[:200])); print(('PASS ' if ok else 'FAIL ') + name + ('  ' + str(info)[:200] if info != '' else ''))

def launch(p, video):
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', f'--use-file-for-fake-video-capture={video}'])
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=True, is_mobile=True, permissions=['camera'], accept_downloads=True)
    return br, ctx

def fresh(page):
    page.evaluate('(async()=>{for(const s of ["pages","photos","thumbs"]) await DB.clear(s); KV.set("scanOrder",[]); KV.set("scanAuto",true)})()')

with sync_playwright() as p:
    # 1) はみ出した書類：自動撮影しない
    br, ctx = launch(p, '/home/claude/bench/cutoff.y4m'); page = ctx.new_page()
    page.goto(BASE + 'scan.html'); page.wait_for_function('document.querySelector("#v").videoWidth>0', timeout=15000)
    fresh(page); page.reload(); page.wait_for_function('document.querySelector("#v").videoWidth>0', timeout=15000)
    time.sleep(5)
    n = page.evaluate('KV.get("scanOrder",[]).length')
    check('cut-off page: no auto-capture', n == 0, (n, page.inner_text('#status')))
    page.screenshot(path='/home/claude/bench/shots_chromium/extra_cutoff.png')
    br.close()
    # 2) 書類なし：何も撮らない・枠も出さない
    br, ctx = launch(p, '/home/claude/bench/nodoc.y4m'); page = ctx.new_page()
    page.goto(BASE + 'scan.html'); page.wait_for_function('document.querySelector("#v").videoWidth>0', timeout=15000)
    fresh(page); page.reload(); page.wait_for_function('document.querySelector("#v").videoWidth>0', timeout=15000)
    pts = []
    for i in range(10): time.sleep(0.5); pts.append(page.evaluate('document.querySelector("#poly").getAttribute("points")'))
    n = page.evaluate('KV.get("scanOrder",[]).length')
    check('empty desk: no capture', n == 0, n)
    check('empty desk: outline mostly absent', sum(1 for x in pts if x) <= 2, sum(1 for x in pts if x))
    check('empty desk: status asks for page', '書類' in page.inner_text('#status'), page.inner_text('#status'))
    # 手で撮れば全体を1ページとして入る
    page.click('#bShutter'); time.sleep(3)
    rec = page.evaluate('KV.get("scanOrder",[]).length ? DB.get("pages",KV.get("scanOrder")[0]).then(r=>[r.found,r.quad,r.srcW,r.srcH]) : null')
    check('empty desk: manual shot keeps full frame', rec and rec[0] is False and abs(rec[1][2][0] - rec[2]) < 2, rec and rec[:1])
    br.close()
    # 3) 別の書類（赤い帯つき）＋ 12MP の写真の取り込み ＋ 25ページの PDF ＋ オフライン
    br, ctx = launch(p, '/home/claude/bench/doc2.y4m'); page = ctx.new_page()
    errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE + 'scan.html'); page.wait_for_function('document.querySelector("#v").videoWidth>0', timeout=15000)
    fresh(page); page.reload(); page.wait_for_function('document.querySelector("#v").videoWidth>0', timeout=15000)
    try: page.wait_for_function('KV.get("scanOrder",[]).length===1', timeout=10000); ok = True
    except Exception: ok = False
    check('second page design: auto-capture', ok)
    meta = {m['name']: m for m in json.load(open('/home/claude/bench/set1/meta.json'))}
    rec = page.evaluate('DB.get("pages",KV.get("scanOrder")[0]).then(r=>({q:r.quad,w:r.srcW}))')
    m = meta['0021']; k = rec['w'] / m['W']
    def cyc(q, t):
        b = 1e9
        for rev in (False, True):
            tt = t[::-1] if rev else t
            for r in range(4): b = min(b, max(math.hypot(q[i][0] - tt[(i + r) % 4][0], q[i][1] - tt[(i + r) % 4][1]) for i in range(4)))
        return b
    e = cyc(rec['q'], [[x * k, y * k] for x, y in m['quad']]) / math.hypot(m['W'] * k, m['H'] * k)
    check('second page design: corners (<1%)', e < 0.01, f'{e*100:.2f}%')
    t0 = time.time()
    page.set_input_files('#fImg', '/home/claude/bench/big12mp.jpg')
    page.wait_for_function('KV.get("scanOrder",[]).length===2 && !document.querySelector(".page .busy")', timeout=60000)
    dt = time.time() - t0
    r = page.evaluate('DB.get("pages",KV.get("scanOrder")[1]).then(r=>[r.srcW,r.srcH,r.outW,r.outH,r.found])')
    check('12MP photo imports and finishes', r[0] == 3024 and r[4], (r, f'{dt:.1f}s'))
    # 25 ページに増やして PDF
    page.evaluate('''(async()=>{const ids=KV.get("scanOrder");for(let i=0;i<23;i++){const src=await DB.get("pages",ids[i%2]);const id="dup"+i;await DB.put("pages",Object.assign({},src,{id}));ids.push(id);}KV.set("scanOrder",ids);})()''')
    page.reload(); time.sleep(2)
    page.click('#bPages'); time.sleep(1)
    check('25 pages listed', page.locator('.page').count() == 25, page.locator('.page').count())
    for q in ('light', 'std', 'high'):
        page.click('#eMake'); time.sleep(0.3)
        page.click(f'#xQual [data-v="{q}"]')
        t0 = time.time(); page.click('#xGo'); page.wait_for_selector('#xDl', timeout=120000); dt = time.time() - t0
        with page.expect_download() as dl: page.click('#xDl')
        path = dl.value.path(); sz = os.path.getsize(path)
        n = len(pypdf.PdfReader(path).pages)
        check(f'25-page PDF ({q})', n == 25, f'{fmt if (fmt:=f"{sz/1e6:.1f}MB") else ""} {dt:.1f}s')
        page.mouse.click(195, 40); time.sleep(0.4)
    # オフライン：一度開いたら、通信なしでも開ける
    page.goto(BASE); time.sleep(2.5)
    has_sw = page.evaluate('navigator.serviceWorker.getRegistration().then(r=>!!(r&&r.active))')
    check('service worker active', has_sw)
    ctx.set_offline(True)
    try:
        page.reload(); page.wait_for_selector('#bShutter', timeout=8000); ok = page.evaluate('typeof Cam === "object"')
    except Exception as e: ok = False
    check('camera app opens offline', ok)
    try:
        page.goto(BASE + 'scan.html'); page.wait_for_selector('#bShutter', timeout=8000); ok = page.evaluate('typeof DocProc === "object" && typeof PDFW === "object"')
    except Exception as e: ok = False
    check('scanner opens offline', ok)
    ctx.set_offline(False)
    check('no JS errors', not errs, errs[:3])
    br.close()

fails = [r for r in results if not r[1]]
print(f'\nextra: {len(results) - len(fails)}/{len(results)} passed')
