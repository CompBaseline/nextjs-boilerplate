> **このファイルは [`SKILL.md`](SKILL.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `SKILL.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> スキルとして読み込まれるのは `SKILL.md` だけです。このファイルは人間が読むための翻訳です。

# Submit Pr

## 事前確認と base

1. `sh .codex/scripts/gh-read.sh auth-status`、ブランチ、HEAD、作業ツリー、upstream、未 push のコミット、既存 PR を確認する。公開にはクリーンな作業ツリーが必要。保護ブランチ、認証失敗、または PR の取得エラーがあれば止まる。未コミットの変更は [commit](../commit/SKILL.md) で扱う。
2. オープンな PR では `baseRefName` を使う。Issue の紐付けだけなら承認を得て [Issue を紐付ける](#issue-を紐付ける)。新規 PR は最新のリリースを解決して base を確認する。クローズまたはマージ済み PR に代わる新規作成や、hotfix の base は確認してから進める。
3. 実際の base を取得する。[Workflow and Agents](../../../docs/rules.md#workflow-and-agents) の基準で同期の要否を判断し、必要なら [base-merge](../../../scripts/base-merge/README.md) を使う。競合時はマージ状態を保ち [resolve-merge](../resolve-merge/SKILL.md) を使う。同期後に送出コミットを数え直す。同じ HEAD が送信先にある場合は push を省く。既存 PR に更新の依頼がなければ、状態を報告する。

## レビューと承認

1. 実装の最後に必須のコメント確認が済んでいることを確認する。公開前に差分を読み、[impl-review](../impl-review/SKILL.md) と [test-review](../test-review/SKILL.md) の見込みをそれぞれ示す。レビューが選ばれた場合は、レビューと必要なコミットのあと、確定した HEAD を対象に事前確認からやり直す。
2. 差分全体とコミットメッセージを読み、[PR テンプレート](../../../.github/pull_request_template.md) から日本語のタイトルと本文を作る。確認結果と保留中の検査を書く。元 Issue は正確な URL で読み、受け入れ条件に沿って紐付け可否を判断する。実際のデフォルトブランチを確認し、マージ時の自動クローズへの影響を示す。
3. base、head、送出コミット、push 先、タイトルと本文の全文、draft か ready か、紐付けとクローズへの影響を示し、対象の外向き操作の承認を得る。既存 PR では、適用される AGENTS.md の確認文言に従う。紐付けだけの承認では、PR と Issue の正確な URL と予定操作を示す。

## Push と PR の公開

1. push の直前に、現在の HEAD とブランチが承認済みの公開元で、作業ツリーがクリーンであり、送信先ブランチの正確な ref が想定どおりか確認する。承認された差分や送信先が変わったら承認を取り直す。承認済みの既存 PR では [更新手順](../../../docs/adr/0069-git-workflow.md) に従い、修正内容の事前コメントと再レビュー依頼の承認を得る。upstream を設定するときは `git push -u origin <branch>`、以後は `git push origin <branch>` を使う。フックを有効にし、[ゲートを先回りして実行しない](../../../docs/playbook.md#do-not-pre-run-the-gates) に従う。
2. 失敗時は機密値を伏せて診断全体を記録する。ローカルの HEAD、作業ツリー、同じリモート ref を再確認する。予定のコミットが届き、フック要件も満たしている場合は、既存 PR の有無を確認して公開を再開する。リモートが動いておらず一時的な通信障害なら、原因を解消して承認済みの同じ push を一度だけ再試行する。再度失敗したらリモートを読み直す。フックの失敗は [repo-ops](../repo-ops/SKILL.md) で診断する。予期しないリモート SHA や不確かな送信先は次の push の前に解決する。
3. 承認済みの PR を作成するか、既存 PR に通常の push が反映されたことを確認する。push で承認が取り消された場合は、既存レビュアーに再レビューを依頼する。タイトルと本文は承認された場合にだけ編集する。実際の URL、base、head を確認する。新規作成後は `CLOSED_LOOP_CODEX=1 .agents/closed-loop/marks.sh prOpenedAt` を実行する。

## Issue を紐付ける

完了した元 Issue に承認済みの **Development** 紐付けを使う。`gh pr view <pr> --json closingIssuesReferences --jq '.closingIssuesReferences[].url'` で正確な Issue URL を確認する。URL がなければ承認済みのサイドバー操作を行い、同じ URL を再確認する。証拠がそろうまで保留し、CI 後に戻る。適用前に head、base、デフォルトブランチを再確認し、紐付けの範囲やクローズへの影響が変わった場合は承認を取り直す。紐付けや検証ができない場合は両方の URL と保留理由を報告する。

## 報告前に CI を確認する

1. `sh .codex/scripts/make-ai.sh load-status` で負荷を確認する。`gh pr view <pr> --json state,headRefOid,baseRefName,mergeable,mergeStateStatus,statusCheckRollup` で PR を読み、`git ls-remote --heads origin "refs/heads/<base>"` で最新の base の先端を確認する。head と base の先端を記録する。クローズまたはマージ済みならその状態を報告する。一時的な取得失敗や不明なマージ可否は再確認する。競合は実際の base で [resolve-merge](../resolve-merge/SKILL.md) を使い、push 後に再確認する。
2. 期待した検査がなければ登録を待ち、[ワークフローの実行条件](../../../.github/workflows/README.md#trigger-strategy) と `gh run list --commit <head-sha>` を読む。出ない検査は保留または未確認とする。待機中・実行中の検査は `gh pr checks <pr> --watch` で追う。監視の終了時か、20 分間状態が変わらなかったときに PR と現在の base を読み直す。head や base が動いたら検証をやり直す。
3. `gh run view <run-id> --log-failed` で失敗を読む。後続の試行があればそれを追う。再実行は、初回の失敗ジョブすべてが判定前の一時的な外部障害で落ちた場合に限る。マージ結果をテストした場合はそのツリーも含め、記録した head と base が対象だったことを確認する。失敗ジョブと依存ジョブを安全に再実行できると確認し、承認を得て `gh run rerun <run-id> --failed --repo <owner/repo>` を使う。要求が通ったか不明なら試行を読み直す。完了まで追い、最初と再試行の結果を記録する。テストや lint の指摘は原因調査に回す。
4. ボットの指摘と [`make ci-verdict PR=<n>`](../../../.makefiles/README.md#ci-verdict) の判定全体を読み、検査結果、コードスキャン、未解決の会話を確認する。判定対象の head と現在の base を確認する。今回の変更で生じた指摘は、受け入れ結果を報告する前に解消するか理由を記録する。承認済みの修正を push したら最初からやり直す。受け入れの証拠がそろったら [Issue を紐付ける](#issue-を紐付ける) に戻る。

## 報告とフォローアップ

PR の実際の URL、base、タイトル、公開コミット数、CI 結果または未確認の理由、Issue の紐付け状況を報告する。CI に任せた検査を明示する。公開後は、適用できるレビュアーがいれば push 前とは別に PR のレビューを提案する。該当するレビュースキルを使い、外部へのコメントは別途承認を得る。公開成功後は、最後のローカル操作として PR の worktree で `make ai-dev-tools-network-clean` を実行する。紐付けだけの場合や公開失敗時は省く。失敗した場合は公開済み URL とともに報告する。
