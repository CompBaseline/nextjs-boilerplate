## PR を merge してよいかを、いまの head の検査から答える
#
# 何を読み、何を不可とするかは scripts/delivery/ci-verdict/README.md を参照。
.PHONY: ci-verdict ## PR のいまの head の検査が、すべて通っているかを答える (PR=<番号>)

PR ?=
export PR

ci-verdict:
	@pnpm exec tsx scripts/delivery/ci-verdict
