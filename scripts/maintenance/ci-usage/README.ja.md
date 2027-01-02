> **このファイルは [`README.md`](README.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `README.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> エージェントが読むのは `README.md` だけです。このファイルは人間が読むための翻訳です。

# PR CI の runner 使用量

指定した PR のコミットを Jobs API の実績で比較する。認証済みの `gh` で GitHub を読み、結果を JSON で出力する。

```sh
pnpm exec tsx scripts/maintenance/ci-usage tmp/ci-usage-input.json
```

## 入力

前後の期間から比較できる PR の head を選ぶ。リポジトリ内の PR 番号と完全な SHA を指定する。
GitHub の実行から PR との紐づきがなくなっている場合、その実行がすべて対象の PR に属すると別途確認できたときだけ、その head の `verifiedRunIds` に実行 ID を指定する。
紐づきが確認できないか、指定が食い違う head は除外する。

```json
{
  "repository": "owner/repository",
  "before": {
    "heads": [{ "pr": 12, "sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }],
    "templateJobs": [
      { "workflow": ".github/workflows/ci.yaml", "job": "test / test", "retained": true }
    ]
  },
  "after": {
    "heads": [{ "pr": 14, "sha": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }],
    "templateJobs": [
      { "workflow": ".github/workflows/ci.yaml", "job": "test / test", "retained": true }
    ]
  }
}
```

各期間のテンプレート展開結果を使い、観測した job を残るものと消えるものに分類する。GitHub が返すワークフローのパスと job 名を使い、再利用ワークフローや matrix の接尾辞も含める。
`templateJobs` を省くと上流だけを計測できる。未分類の job と件数は出力に残り、分類が揃うまでその期間のテンプレート推計は空になる。テンプレートから作ったリポジトリを実測する場合は、そのリポジトリと前後の対象を指定する。

## 集計する項目

- 登録待ちを過ぎ、取り消しなしで初回試行が完了した PR の実行を比較する。対象外の head と理由も出す。GitHub-hosted job が一件も起動しなかった完了済み head はゼロとして集計する。
- job と完了までの時間は [Actions Jobs API](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run) から読む。スキップされた job、self-hosted の job、runner 割り当て前に取り消された job はゼロとして扱う。割り当て済みの runner グループが不明か、runner の記録が欠けている場合は head を除外する。
- runner 秒は job ごとに足し、課金換算分は job ごとに分へ切り上げてから足す。時刻は秒単位なので、割り当て済みの job で開始と終了が同じ秒なら1分とする。[GitHub の課金ルール](https://docs.github.com/en/billing/reference/actions-runner-pricing) に沿った概算である。
- head ごとの経過時間は、対象のワークフローが作られてから最後の job が完了するまでとする。job 数と runner 使用量の合計と中央値、経過時間の中央値と nearest-rank 法の P95 を出す。テンプレート分は記録された job のうち残るものを抽出した推計であり、別リポジトリの課金とスケジューリングはそこでの実行によって決まる。

## 関連 ADR

- [0072](../../../docs/adr/0072-ci-configuration.md) は CI の起動条件を定める。
- [0076](../../../docs/adr/0076-inspection-declaration-discipline.md) は不完全な観測の報告方法を定める。
