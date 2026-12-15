"""無音カメラの通しテスト。python3 e2e_cam.py chromium|webkit"""
import sys, time, json, os, io
from playwright.sync_api import sync_playwright
from PIL import Image

ENGINE = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
BASE = 'http://localhost:8123/cam/'
SHOT = f'/home/claude/bench/shots_{ENGINE}'
os.makedirs(SHOT, exist_ok=True)
results = []
def check(name, ok, info=''):
    results.append((name, bool(ok), info)); print(('PASS ' if ok else 'FAIL ') + name + ('  ' + str(info) if info else ''))

with sync_playwright() as p:
    if ENGINE == 'chromium':
        br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=/home/claude/bench/doc_portrait.y4m', '--autoplay-policy=no-user-gesture-required'])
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
        page.wait_for_function('document.querySelector("#v").videoWidth > 0', timeout=15000)
        page.wait_for_selector('#msg', state='hidden', timeout=8000)
        cam_ok = True
    except Exception as e:
        cam_ok = False
    vw = page.evaluate('[document.querySelector("#v").videoWidth, document.querySelector("#v").videoHeight]')
    check('camera starts', cam_ok, vw)
    page.screenshot(path=f'{SHOT}/cam_main.png')
    # 音：audio トラックが無いこと
    check('no audio track', page.evaluate('Cam.st.stream ? Cam.st.stream.getAudioTracks().length === 0 : false'))
    # 4:3 の枠
    def box():
        return page.evaluate('(()=>{const r=document.querySelector("#vf").getBoundingClientRect();return [r.width,r.height]})()')
    w, h = box(); check('ratio 4:3 box (portrait 3:4)', abs(w / h - 0.75) < 0.02, (w, h))
    # 1枚撮影
    n0 = page.evaluate('DB.all("thumbs").then(a=>a.length)')
    page.click('#bShutter')
    page.wait_for_function(f'DB.all("thumbs").then(a=>a.length) .then(n=>n>{n0})', timeout=8000) if False else time.sleep(1.5)
    n1 = page.evaluate('DB.all("thumbs").then(a=>a.length)')
    check('single shot saved', n1 == n0 + 1, (n0, n1))
    check('thumb visible', page.is_visible('#thumbImg'))
    rec = page.evaluate('DB.all("thumbs").then(a=>a.sort((x,y)=>y.t-x.t)[0]).then(r=>[r.w,r.h,r.size])')
    check('photo is 3:4 and full res', abs(rec[0] / rec[1] - 0.75) < 0.01 and rec[1] >= 1000, rec)
    # 連写
    sh = page.locator('#bShutter').bounding_box()
    page.mouse.move(sh['x'] + sh['width'] / 2, sh['y'] + sh['height'] / 2)
    page.mouse.down(); time.sleep(2.2); page.mouse.up(); time.sleep(1.5)
    n2 = page.evaluate('DB.all("thumbs").then(a=>a.length)')
    check('burst shoots several', n2 - n1 >= 4, n2 - n1)
    # タイマー 3秒
    page.click('#bTimer'); time.sleep(0.2)
    check('timer label 3s', page.inner_text('#bTimer small') == '3s')
    page.click('#bShutter'); time.sleep(1.2)
    check('countdown visible', page.is_visible('#count'), page.inner_text('#count') if page.is_visible('#count') else '')
    page.screenshot(path=f'{SHOT}/cam_timer.png')
    time.sleep(3)
    n3 = page.evaluate('DB.all("thumbs").then(a=>a.length)')
    check('timer shot saved', n3 == n2 + 1, (n2, n3))
    page.click('#bTimer'); page.click('#bTimer')  # 10s → off
    check('timer off', page.inner_text('#bTimer small') == '')
    # 比率
    page.click('#bRatio'); time.sleep(0.3); w, h = box(); check('ratio 16:9', abs(w / h - 9 / 16) < 0.02, (w, h))
    page.click('#bShutter'); time.sleep(1.5)
    r169 = page.evaluate('DB.all("thumbs").then(a=>a.sort((x,y)=>y.t-x.t)[0]).then(r=>r.w/r.h)')
    check('16:9 photo matches box', abs(r169 - 9 / 16) < 0.01, r169)
    page.click('#bRatio'); time.sleep(0.3); w, h = box(); check('ratio 1:1', abs(w / h - 1) < 0.02, (w, h))
    page.click('#bRatio'); time.sleep(0.3); w, h = box()
    sw = page.evaluate('(()=>{const r=document.querySelector("#stage").getBoundingClientRect();return r.width/r.height})()')
    check('ratio full', abs(w / h - sw) < 0.02, (w, h))
    page.click('#bRatio'); time.sleep(0.3)
    # グリッド
    page.click('#bGrid'); check('grid on', page.is_visible('#grid')); page.click('#bGrid'); check('grid off', not page.is_visible('#grid'))
    # ズーム（デジタル）
    zr = page.evaluate('[...document.querySelectorAll("#zoomrow button")].map(b=>b.textContent)')
    check('zoom chips', len(zr) >= 2, zr)
    page.click('#zoomrow button:nth-child(2)'); time.sleep(0.4)
    tr = page.evaluate('document.querySelector("#v").style.transform + "|" + Cam.st.zoom')
    check('zoom 2x applied', '2' in tr, tr)
    page.click('#bShutter'); time.sleep(1.5)
    z2 = page.evaluate('DB.all("thumbs").then(a=>a.sort((x,y)=>y.t-x.t)[0]).then(r=>[r.w,r.h])')
    check('2x photo is cropped (half size)', z2[1] < rec[1] * 0.6 or page.evaluate('!!Cam.st.hw'), (z2, rec))
    page.click('#zoomrow button:nth-child(1)'); time.sleep(0.3)
    # 設定
    page.click('#bSet'); time.sleep(0.4); page.screenshot(path=f'{SHOT}/cam_settings.png')
    check('settings opens', page.is_visible('.sheet'))
    page.click('#sBl'); check('blink toggled off', page.evaluate('KV.get("blink",true)') is False)
    page.click('#sBl'); page.click('#sClose'); time.sleep(0.2)
    check('settings closed', not page.is_visible('.sheet'))
    # ギャラリー
    page.click('#bThumb'); time.sleep(0.6)
    page.screenshot(path=f'{SHOT}/cam_gallery.png')
    total = page.evaluate('DB.all("thumbs").then(a=>a.length)')
    tiles = page.locator('.gal button').count()
    check('gallery shows all photos', tiles == total, (tiles, total))
    # 1枚表示
    page.click('.gal button >> nth=0'); time.sleep(1.0)
    check('viewer opens', page.is_visible('#view'))
    page.screenshot(path=f'{SHOT}/cam_viewer.png')
    src = page.evaluate('document.querySelectorAll(".vslide img")[0].src')
    check('viewer loads full image', src.startswith('blob:'), src[:30])
    # 保存（ダウンロード経由）
    with page.expect_download(timeout=8000) as dl:
        page.click('#vShare'); time.sleep(0.6)
        if page.evaluate('!!document.querySelector(".toast") && document.querySelector(".toast").textContent.includes("もう一度")'):
            page.click('#vShare')
    d = dl.value; path = d.path()
    try:
        im = Image.open(path); check('download is valid JPEG', im.format == 'JPEG', (d.suggested_filename, im.size))
    except Exception as e:
        check('download is valid JPEG', False, e)
    # 1枚表示で削除
    before = page.evaluate('DB.all("thumbs").then(a=>a.length)')
    page.click('#vDel'); time.sleep(0.3); page.click('.dlg [data-v="1"]'); time.sleep(0.8)
    after = page.evaluate('DB.all("thumbs").then(a=>a.length)')
    check('viewer delete', after == before - 1, (before, after))
    page.click('#vBack'); time.sleep(0.5)
    check('back to gallery', page.is_visible('#gal') and not page.is_visible('#view'))
    # 選択して削除
    page.click('#galSel'); time.sleep(0.2)
    page.click('.gal button >> nth=0'); page.click('.gal button >> nth=1')
    check('select count title', '2枚' in page.inner_text('#galTitle'), page.inner_text('#galTitle'))
    page.click('#gDel'); time.sleep(0.3); page.click('.dlg [data-v="1"]'); time.sleep(0.8)
    after2 = page.evaluate('DB.all("thumbs").then(a=>a.length)')
    check('multi delete', after2 == after - 2, (after, after2))
    # 選んで PDF へ
    page.click('#galSel'); time.sleep(0.2)
    if page.inner_text('#galSel') == '選択': page.click('#galSel'); time.sleep(0.2)
    page.click('.gal button >> nth=0'); page.click('.gal button >> nth=1')
    page.click('#gPdf')
    page.wait_for_url('**/scan.html*', timeout=8000)
    try:
        page.wait_for_selector('#edit:not([hidden])', timeout=15000)
        page.wait_for_function('document.querySelectorAll(".page").length===2 && !document.querySelector(".page .busy")', timeout=30000)
        ok = True
    except Exception as e:
        ok = False
    check('photos → PDF scanner handoff', ok, page.evaluate('document.querySelectorAll(".page").length'))
    page.screenshot(path=f'{SHOT}/cam_to_scan.png')
    # 横向き
    page.goto(BASE); page.set_viewport_size({'width': 844, 'height': 390}); time.sleep(2.5)
    page.screenshot(path=f'{SHOT}/cam_landscape.png')
    sb = page.evaluate('(()=>{const s=document.querySelector("#bShutter").getBoundingClientRect();return [s.left,s.top,s.width]})()')
    check('landscape: shutter on right side', sb[0] > 700, sb)
    page.set_viewport_size({'width': 390, 'height': 844}); time.sleep(0.5)
    # 前面カメラ切り替え（偽カメラは1台なので、落ちないことを確認）
    if page.is_enabled('#bFlip'): page.click('#bFlip'); time.sleep(2.5)
    else: check('flip disabled with one camera', True)
    check('flip does not break camera', page.evaluate('document.querySelector("#v").videoWidth>0') or page.is_visible('#msg'))
    check('no JS errors', not [e for e in errs if 'favicon' not in e], errs[:5])
    br.close()

fails = [r for r in results if not r[1]]
print(f'\n{ENGINE}: {len(results) - len(fails)}/{len(results)} passed')
json.dump(results, open(f'/home/claude/bench/e2e_cam_{ENGINE}.json', 'w'), ensure_ascii=False)
