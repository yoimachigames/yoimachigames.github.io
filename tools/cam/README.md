# 無音カメラ ／ きれいPDF

`docs/cam/` に置く、サイトからはリンクしない道具。シャッター音の出ないカメラ（`/cam/`）と、書類を撮ってきれいな PDF にするスキャナー（`/cam/scan.html`）。写真も PDF も端末の中だけで処理する。

- 組み立て：`python3 tools/cam/build.py docs/cam`（`*.src.html` と `sw.src.js` の `__V__` に版を入れる。`docs/cam/vendor/` の pdf.js はそのまま残す）
- 書類の検出・台形補正・きれい化は `docproc.js`、PDF の書き出しは `pdfwriter.js`（外部ライブラリなし）
- `tests/`：合成写真での検出の精度テスト（`gen.py` → `run.js`）と、Playwright での通しテスト（`e2e_*.py`。偽カメラの動画と `localhost:8123` を前提にしたパスが入っている）
