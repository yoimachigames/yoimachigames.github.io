# 宵待舎（Yoimachi）公式サイト

スタジオの公式サイトと開発日記。GitHub Pages が `docs/` をそのまま配信する。

## 更新のしかた

```
pip install markdown opencv-python-headless
python3 build.py          # content/ から docs/ の HTML を作り直す
```

- 開発日記：`content/devlog/YYYY-MM-DD-slug.ja.md` と `.en.md` を足して `build.py`。前置きは title・date・summary・image。本文の `{root}` はサイトの一番上を指す
- App Store で公開されたら：`content/games.json` の `appstore.id` にアプリの番号（ぷかっと！6848439272、すしピタ！6849470867、ゴムひこうき 6848444584）を入れて `build.py`。「App Storeで近日公開」が「App Storeで見る」のリンクになる
- Steam のストアページができたら：`content/games.json` の `steam_app_id` に数字を入れて `build.py`。ゲームのページとトップに「ウィッシュリストに入れる」が出る
- ドメインが決まったら：`content/site.json` の `site_url` を入れて `build.py`（正規 URL・言語の対応・サイトマップ・SNS 用の画像の URL が入る）。`docs/CNAME` も置く
- 連絡先・X：`content/site.json` の `contact_email`・`x_url`
- 無音カメラ・きれいPDF：`docs/cam/`（サイトからはリンクしない道具。`build.py` は触らない。作り直しは `tools/cam/README.md`）
- カピバラ詰め放題：`docs/tsume/`（`build.py` は触らない。元は yoimachi-factory `games/08-kapi-tsume` の `dist/`。`5/`〜`67/` は匹数入りのリンクカード）
- すしピタ！ブラウザ版：`docs/sushi/`（元は yoimachi-factory `games/06-sushipita-web/build.py`）
- カピわっか！試し遊び：`docs/wakka/`（元は yoimachi-factory `games/09-kapi-wakka/build-web.cjs`。検索に出さない。2027-01-02 に App Store で公開 → ホームの下に店への入口、ゲーム一覧と `docs/chapo/wakka/`（案内ページ）を足した）
- 絵・体験版・プレスキット：`tools/prepare_assets.py` がゲームの作業場所から作る（中身はこのリポジトリに入っているものが正）

## 決まり

- 運営者の名前は「宵待舎（Yoimachi）」だけ。個人名・会社名は書かない
- コミットの作者は `Yoimachi <noreply@yoimachi.invalid>`
