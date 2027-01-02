## CI を同時に走らせる PR の数を抑える
#
# 枠の決まりと、止める・再開する対象は scripts/delivery/ci-queue/README.md を参照。
.PHONY: ci-queue ## 担当の PR の CI と枠の空きを一覧にする (PRS=<n,n> WORKERS=<n> か SLOTS=<n>)
.PHONY: ci-hold ## PR 1 本の、終わっていない CI を止める (PR=<番号>)
.PHONY: ci-resume ## ci-hold で止めた CI を再開する (PR=<番号>)

PRS ?=
WORKERS ?=
SLOTS ?=
PR ?=
export PRS
export WORKERS
export SLOTS
export PR

ci-queue:
	@pnpm exec tsx scripts/delivery/ci-queue list

ci-hold:
	@pnpm exec tsx scripts/delivery/ci-queue hold

ci-resume:
	@pnpm exec tsx scripts/delivery/ci-queue resume
