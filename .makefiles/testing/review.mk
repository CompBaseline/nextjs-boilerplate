## 落ちた基準画像を手元で見直す
#
# 作業ツリーと CI の引数の扱いは .makefiles/README.md を参照。
# 比較も撮り直しも行わず、コンテナも置き場も要らないため。
.PHONY: vrt-review ## 落ちた story を使い捨ての作業ツリーで開く (CI のコメントが出す 1 行)
.PHONY: e2e-review ## 落ちた画面を使い捨ての作業ツリーで開く (CI のコメントが出す 1 行)
.PHONY: vrt-compare ## 基準画像の前後を手元の 1 画面で見比べる (PR=<番号>)
.PHONY: review-clean ## 見直しで生やした作業ツリーを登録ごと片付ける

# 見る対象のブランチと、CI の実行 id。RUN を渡すと、その実行が撮った一式も落として配る。
BRANCH ?=
RUN ?=
export BRANCH
export RUN

# 見る範囲。撮影の側 (vrt.mk / e2e.mk) が持つ VRT_ONLY / E2E_ONLY と同じ集合を、同じ名前で受ける。
# 宣言をここでも持つのは、片方のファイルの宣言に暗黙依存すると include の順序を変えただけで静かに
# 空になるため。
VRT_ONLY ?=
E2E_ONLY ?=
export VRT_ONLY
export E2E_ONLY

# 待ち受けるポート。開発サーバ (3000) / Storybook (6006) / make e2e (3100) のどれとも別にする。
# 塞がっていれば手前で止まるので、そのときは空いている番号をここへ渡す。
VRT_REVIEW_PORT ?= 6106
E2E_REVIEW_PORT ?= 3200
export VRT_REVIEW_PORT
export E2E_REVIEW_PORT

# 見比べる PR の番号と、待ち受ける宛先。宛先を変えると、この機械の外からも開ける。
PR ?=
VRT_COMPARE_PORT ?= 6206
VRT_COMPARE_HOST ?= 127.0.0.1
export PR
export VRT_COMPARE_PORT
export VRT_COMPARE_HOST
VRT_COMPARE_WRITE ?=
export VRT_COMPARE_WRITE

vrt-review:
	@pnpm exec tsx scripts/verification/review vrt

e2e-review:
	@pnpm exec tsx scripts/verification/review e2e

vrt-compare:
	@pnpm exec tsx scripts/verification/vrt-compare

review-clean:
	@pnpm exec tsx scripts/verification/review clean
