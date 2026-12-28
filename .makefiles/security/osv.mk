## 依存脆弱性スキャン（OSV）
.PHONY: osv-scan ## 依存ライブラリの脆弱性を OSV データベースで見る（報告専用）
.PHONY: osv-scan-release ## 昇格前に OSV の検出結果でゲートする

# Trivy とも pnpm audit とも参照するデータベースが違う。件数は一致せず、突合して差分を潰そうと
# しない。ゲートの判断は docs/adr/0054-security-operations.md を参照。
#
# 抑止は osv-scanner.toml が持つ。理由と撤回条件を各エントリへ書く様式は他のスキャナと同じ。
OSV_FLAGS := --lockfile pnpm-lock.yaml --config osv-scanner.toml

# `OSV_DETECT_FILE` は、検出があったときに空のファイルを作る先。渡すのは CI だけで、検出の有無を
# 知らないと、PR コメントと週次の通知を出すべきかを決められない。
# **exit code では伝えない** —— レシピが失敗すると make は必ず 2 を返すので、呼び出し側では
# 「見つかった」と「走らなかった」を区別できない。検出は 0、走らなかったときだけ非ゼロで終わる。

# 報告専用。昇格時のゲートは osv-scan-release が担う。
# osv-scanner は検出で 1、それ以外の異常で 1 以外の非ゼロを返す。
osv-scan:
	@command -v osv-scanner >/dev/null 2>&1 || { echo "❌ osv-scanner が PATH にありません。make install-tools を実行し、shell の mise activate を済ませてください。"; exit 1; }
	@osv-scanner scan source $(OSV_FLAGS); code=$$?; \
	if [ $$code -eq 0 ]; then exit 0; fi; \
	if [ $$code -ne 1 ]; then exit $$code; fi; \
	if [ -n "$${OSV_DETECT_FILE:-}" ]; then touch "$$OSV_DETECT_FILE"; fi

# 昇格（保護ブランチ宛 PR）の一点だけがゲート。osv-scanner は検出があれば非ゼロで終わるので、
# severity の閾値は Makefile では指定しない。
osv-scan-release:
	@command -v osv-scanner >/dev/null 2>&1 || { echo "❌ osv-scanner が PATH にありません。make install-tools を実行し、shell の mise activate を済ませてください。"; exit 1; }
	@osv-scanner scan source $(OSV_FLAGS)
